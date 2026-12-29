"""DiviTracker Flask Application Factory."""

import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, Response, g, has_request_context, render_template, session
from sqlalchemy import inspect, text
from werkzeug.exceptions import HTTPException

from app.config import Config, DevelopmentConfig, ProductionConfig, TestingConfig
from app.extensions import db, migrate
from app.pwa import compute_pwa_cache_version, compute_static_asset_version
from app.routes.admin import admin_bp
from app.routes.dividends import dividends_bp
from app.routes.investments import investments_bp
from app.routes.main import main_bp
from app.settings import format_currency, get_user_settings
from app.utils import get_version


def create_app(config_name: str = "development") -> Flask:
    """
    Application factory for creating Flask app instances.

    Args:
        config_name: Configuration environment name ('development', 'testing', 'production')

    Returns:
        Configured Flask application instance
    """
    app = Flask(
        __name__,
        template_folder=str(Path(__file__).parent.parent / "templates"),
        static_folder=str(Path(__file__).parent.parent / "static"),
    )

    # Load configuration
    config_mapping: dict[str, type[Config]] = {
        "development": DevelopmentConfig,
        "testing": TestingConfig,
        "production": ProductionConfig,
    }
    config_class = config_mapping.get(config_name, DevelopmentConfig)
    app.config.from_object(config_class)

    # Configure logging
    _configure_logging(app)

    # Initialize extensions
    db.init_app(app)
    migrate.init_app(app, db)

    # Register blueprints
    app.register_blueprint(main_bp)
    app.register_blueprint(investments_bp)
    app.register_blueprint(dividends_bp)
    app.register_blueprint(admin_bp)

    # Get version and deterministic PWA asset/cache versions once during initialization
    app_version = get_version()
    static_path = Path(app.static_folder or str(Path(__file__).parent.parent / "static"))
    template_path = Path(app.template_folder or str(Path(__file__).parent.parent / "templates"))
    static_asset_version = compute_static_asset_version(static_path)
    pwa_cache_version = compute_pwa_cache_version(static_path, template_path, app_version)
    app.config["PWA_ASSET_VERSION"] = static_asset_version
    app.config["PWA_CACHE_VERSION"] = pwa_cache_version

    # Register template context processors for currency formatting
    @app.context_processor
    def inject_settings() -> dict:
        """Inject user settings into all templates."""
        settings = get_user_settings()

        def get_local_time() -> datetime:
            """Get current time in user's configured timezone."""
            utc_now = datetime.now(timezone.utc)
            local_tz = timezone(timedelta(hours=settings.timezone.offset_hours))
            return utc_now.astimezone(local_tz)

        return {
            "currency_symbol": settings.currency.symbol,
            "currency_code": settings.currency.code,
            "currency_name": settings.currency.name,
            "thousands_separator": settings.formatting.thousands_separator,
            "decimal_separator": settings.formatting.decimal_separator,
            "decimal_places": settings.formatting.decimal_places,
            "format_currency": format_currency,
            "now": get_local_time,
            "timezone_name": settings.timezone.name,
            "sidebar_position": settings.layout.sidebar_position,
            "app_version": app_version,
            "static_asset_version": static_asset_version,
        }

    # Register error handlers
    _register_error_handlers(app)

    # Register default response security headers
    _register_security_headers(app)

    # Create database tables
    with app.app_context():
        db.create_all()
        _ensure_schema_columns()

    app.logger.info("DiviTracker application initialized successfully")

    return app


def _ensure_schema_columns() -> None:
    """Ensure new columns exist in legacy SQLite databases."""
    inspector = inspect(db.engine)
    if "investments" in inspector.get_table_names():
        columns = {col["name"] for col in inspector.get_columns("investments")}
        if "current_value" not in columns:
            db.session.execute(text("ALTER TABLE investments ADD COLUMN current_value FLOAT"))
            db.session.commit()


def _register_error_handlers(app: Flask) -> None:
    """
    Register custom error handlers for the application.

    Args:
        app: Flask application instance
    """

    @app.errorhandler(404)
    def not_found_error(error: HTTPException) -> tuple[str, int]:
        """Handle 404 Not Found errors."""
        return (
            render_template(
                "errors.html",
                error_code=404,
                error_title="Page Not Found",
                error_message="The page you're looking for doesn't exist or has been moved.",
                error_icon="🔍",
            ),
            404,
        )

    @app.errorhandler(500)
    def internal_error(error: HTTPException) -> tuple[str, int]:
        """Handle 500 Internal Server errors."""
        db.session.rollback()  # Roll back any failed transactions
        return (
            render_template(
                "errors.html",
                error_code=500,
                error_title="Internal Server Error",
                error_message="Something went wrong on our end. Please try again later.",
                error_icon="⚠️",
            ),
            500,
        )

    @app.errorhandler(403)
    def forbidden_error(error: HTTPException) -> tuple[str, int]:
        """Handle 403 Forbidden errors."""
        return (
            render_template(
                "errors.html",
                error_code=403,
                error_title="Access Forbidden",
                error_message="You don't have permission to access this resource.",
                error_icon="🚫",
            ),
            403,
        )

    @app.errorhandler(400)
    def bad_request_error(error: HTTPException) -> tuple[str, int]:
        """Handle 400 Bad Request errors."""
        return (
            render_template(
                "errors.html",
                error_code=400,
                error_title="Bad Request",
                error_message="The server couldn't understand your request.",
                error_icon="❌",
            ),
            400,
        )


def _configure_logging(app: Flask) -> None:
    """
    Configure application logging.

    Args:
        app: Flask application instance
    """
    log_level = logging.DEBUG if app.debug else logging.INFO
    logging.basicConfig(
        level=log_level,
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    app.logger.setLevel(log_level)


def _register_security_headers(app: Flask) -> None:
    """Register low-risk default HTTP security headers and flash cache guards."""

    @app.before_request
    def _track_flashed_messages() -> None:
        g.had_flashed_messages = bool(session.get("_flashes"))

    @app.after_request
    def _set_security_headers(response: Response) -> Response:
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Content-Security-Policy",
            "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
        )
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), geolocation=(), microphone=(), accelerometer=()",
        )
        if (
            has_request_context()
            and getattr(g, "had_flashed_messages", False)
            and not session.get("_flashes")
            and response.status_code == 200
            and "text/html" in (response.content_type or "")
        ):
            response.headers["Cache-Control"] = "private, no-store"
        return response
