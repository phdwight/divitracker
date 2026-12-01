@user @routes
Feature: Web Routes
    As a user
    I want to navigate the DiviTracker web application
    So that I can manage my investments and dividends

    Background:
        Given the application is configured for testing

    # Error Handling
    Scenario: 404 page for non-existent route
        When I visit "/this-page-does-not-exist"
        Then I should see status code 404
        And I should see "404" in the page
        And I should see "Page Not Found" in the page

    Scenario: 404 page has navigation links
        When I visit "/non-existent-page"
        Then I should see status code 404
        And I should see navigation to dashboard

    Scenario: 404 shows error icon
        When I visit "/does-not-exist"
        Then I should see status code 404
        And I should see "error-icon" in the page

    # Main Routes
    Scenario: Favicon loads successfully
        When I visit "/favicon.ico"
        Then I should see status code 200
        And I should see "<svg" in the page

    Scenario: Index page loads successfully
        When I visit "/"
        Then I should see status code 200
        And I should see "DiviTracker" in the page

    Scenario: Index shows empty state when no investments
        When I visit "/"
        Then I should see status code 200
        And I should see "No investments yet" in the page

    Scenario: Index shows investments when they exist
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/?hide_zero=false"
        Then I should see status code 200
        And I should see "Test Investment" in the page

    Scenario: Yield breakdown page loads
        When I visit "/reports/yield-breakdown"
        Then I should see status code 200
        And I should see "Yield Calculation Breakdown" in the page

    Scenario: Yield breakdown with year parameter
        When I visit "/reports/yield-breakdown?year=2025"
        Then I should see status code 200
        And I should see "2025" in the page

    Scenario: Yield breakdown shows formula
        When I visit "/reports/yield-breakdown"
        Then I should see "Total Dividends Received" in the page
        And I should see "Sum of Average Investment Amounts" in the page

    # Dividend Graph Routes
    Scenario: Dividend graph page loads
        When I visit "/reports/dividends-chart"
        Then I should see status code 200
        And I should see "Dividend Graph" in the page

    Scenario: Dividend graph with year filter
        When I visit "/reports/dividends-chart?year=2025"
        Then I should see status code 200
        And I should see "2025" in the page

    Scenario: Dividend graph shows chart container
        When I visit "/reports/dividends-chart"
        Then I should see "dividendChart" in the page

    Scenario: Dividend graph has cumulative toggle
        When I visit "/reports/dividends-chart"
        Then I should see "Show Cumulative Line" in the page
        And I should see "showCumulative" in the page

    Scenario: Dividend graph has summary cards
        When I visit "/reports/dividends-chart"
        Then I should see "Total Displayed" in the page
        And I should see "Highest" in the page

    # Pagination
    Scenario: Index pagination with page parameter
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/?page=1&hide_zero=false"
        Then I should see status code 200
        And I should see "Test Investment" in the page

    Scenario: Index pagination with per_page parameter
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/?per_page=5&hide_zero=false"
        Then I should see status code 200
        And I should see "Test Investment" in the page

    # Hide Zero Filter
    Scenario: Hide zero dividends filter checkbox
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/?hide_zero=false"
        Then I should see "Hide zero dividends" in the page

    Scenario: Hide zero investments filter checkbox
        Given an investment "Empty Holding" with ticker "ZERO" and amount 0 exists
        When I visit "/?hide_zero=false&hide_zero_investments=true"
        Then I should see "Hide zero investments" in the page
        And I should not see "Empty Holding" in the page

    Scenario: Show zero investments when filter is disabled
        Given an investment "Empty Holding" with ticker "ZERO" and amount 0 exists
        When I visit "/?hide_zero=false&hide_zero_investments=false"
        Then I should see "Empty Holding" in the page

    # Search, Sort, and Consolidated View Menu
    Scenario: Dashboard search filters investments by query
        Given an investment "Alpha Corp" with ticker "ALPH" exists
        And an investment "Beta Fund" with ticker "BETA" exists
        When I visit "/?hide_zero=false&q=Alpha"
        Then I should see status code 200
        And I should see "Alpha Corp" in the page
        And I should not see "Beta Fund" in the page

    Scenario: Dashboard supports sorting holdings by column
        Given an investment "Alpha Corp" with ticker "ALPH" exists
        When I visit "/?hide_zero=false&sort=yield&dir=desc"
        Then I should see status code 200
        And I should see "Alpha Corp" in the page

    Scenario: Consolidated View menu contains display and privacy controls
        When I visit "/"
        Then I should see "Holdings filters" in the page
        And I should see "Hide amounts" in the page
        And I should see "Hide zero dividends" in the page
        And I should see "Hide zero investments" in the page

    # Version Display
    Scenario: Footer displays version number
        When I visit "/"
        Then I should see "Version" in the page

    Scenario: Version matches expected format
        When I visit "/"
        Then the page should contain version in footer

    # Investment Routes
    Scenario: Add investment page loads
        When I visit "/investments/new"
        Then I should see status code 200
        And I should see "Add Investment" in the page

    Scenario: Add new investment via POST
        When I submit new investment with name "Apple Inc." ticker "AAPL" and amount "5000"
        Then I should see "Created new investment" in the page
        And the investment "Apple Inc." should exist with ticker "AAPL" and amount 5000

    Scenario: Add to existing investment
        Given an investment "Test Investment" with ticker "TEST" and amount 10000 exists
        When I submit new investment with name "Test Investment" ticker "TEST" and amount "2000"
        Then I should see "Added" in the page
        And the investment "Test Investment" should have total 12000

    Scenario: Add investment with empty name shows error
        When I submit new investment with name "" ticker "TEST" and amount "1000"
        Then I should see "required" in the page

    Scenario: View investment details page
        Given an investment "Test Investment" with ticker "TEST" exists
        When I view the investment "Test Investment"
        Then I should see status code 200
        And I should see "Test Investment" in the page
        And I should see "TEST" in the page

    Scenario: View non-existent investment shows error
        When I visit "/investments/99999" with redirects
        Then I should see "not found" in the page

    Scenario: Edit investment page loads
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit the edit page for investment "Test Investment"
        Then I should see status code 200
        And I should see "Edit Test Investment" in the page

    Scenario: Edit investment via POST
        Given an investment "Test Investment" with ticker "TEST" and amount 10000 exists
        When I update investment "Test Investment" to name "Updated Investment" ticker "UPD" and amount "15000"
        Then I should see "updated successfully" in the page
        And the investment "Updated Investment" should exist with ticker "UPD" and amount 15000

    Scenario: Add new investment with current value via POST
        When I submit new investment with name "Paper Gain Corp" ticker "PGC" amount "10000" and current value "11500"
        Then I should see "Created new investment" in the page
        And the investment "Paper Gain Corp" should have current value 11500

    Scenario: View investment details shows current value and paper gain or loss
        Given an investment "Gain Stock" with ticker "GAIN" amount 10000 and current value 11200 exists
        When I view the investment "Gain Stock"
        Then I should see status code 200
        And I should see "Current Value" in the page
        And I should see "+12.00%" in the page

    Scenario: View investment details shows paper loss
        Given an investment "Loss Stock" with ticker "LOSS" amount 10000 and current value 8800 exists
        When I view the investment "Loss Stock"
        Then I should see status code 200
        And I should see "-12.00%" in the page

    Scenario: Delete investment
        Given an investment "To Delete" with ticker "DEL" exists
        When I delete investment "To Delete"
        Then I should see "deleted successfully" in the page
        And the investment "To Delete" should not exist

    Scenario: API returns investment data
        Given an investment "Test Investment" with ticker "TEST" exists
        When I request "/investments/api"
        Then I should get JSON with investment "Test Investment"

    # Dividend Routes
    Scenario: Add dividend page loads with investments
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/dividends/new"
        Then I should see status code 200
        And I should see "Record Dividend" in the page

    Scenario: Add dividend page shows message when no investments
        When I visit "/dividends/new"
        Then I should see "No investments found" in the page

    Scenario: Add dividend page with preselected investment
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit add dividend page with preselected investment "Test Investment"
        Then I should see "selected" in the page
        And I should see "10000.00" in the page

    Scenario: Add dividend via POST
        Given an investment "Test Investment" with ticker "TEST" exists
        When I submit dividend of "100" with frequency "quarterly" and notes "Q4 2025" for "Test Investment"
        Then I should see "Added quarterly dividend" in the page
        And the dividend should exist with amount 100 and frequency "quarterly"

    Scenario: Add dividend without investment shows error
        When I submit dividend of "100" with frequency "monthly" without investment
        Then I should see "required" in the page

    Scenario: Add dividend with invalid frequency shows error
        Given an investment "Test Investment" with ticker "TEST" exists
        When I submit dividend of "100" with frequency "weekly" for "Test Investment"
        Then I should see "invalid" in the page

    Scenario: Delete dividend
        Given an investment "Test Investment" with dividends exists
        When I delete a dividend for "Test Investment"
        Then I should see "deleted successfully" in the page

    Scenario: Delete non-existent dividend shows error
        When I try to delete dividend with ID 99999
        Then I should see "not found" in the page

    Scenario: Edit dividend page loads
        Given an investment "Test Investment" with dividends exists
        When I visit the edit page for a dividend of "Test Investment"
        Then I should see status code 200
        And I should see "Edit Dividend" in the page

    Scenario: Edit dividend page not found
        When I visit "/dividends/99999/edit" with redirects
        Then I should see "not found" in the page

    Scenario: Edit dividend via POST
        Given an investment "Test Investment" with dividends exists
        When I update a dividend for "Test Investment" to amount "75" frequency "monthly" and notes "Updated"
        Then I should see "Updated monthly dividend" in the page

    Scenario: Edit dividend with invalid data shows error
        Given an investment "Test Investment" with dividends exists
        When I update a dividend for "Test Investment" with invalid amount
        Then I should see "invalid" in the page

    Scenario: Edit dividend with investment amount at time
        Given an investment "Test Investment" with dividends exists
        When I update a dividend for "Test Investment" with investment amount "8000"
        Then I should see "Updated" in the page
        And the dividend should have investment amount at time 8000

    # Optimistic UI & Page Skeletons
    Scenario: Application shell renders optimistic UI target page skeletons
        When I visit "/"
        Then I should see status code 200
        And I should see "optimistic-skeleton-root" in the page
        And the page should include optimistic skeleton for "dashboard"
        And the page should include optimistic skeleton for "dividend-graph"
        And the page should include optimistic skeleton for "yield-breakdown"
        And the page should include optimistic skeleton for "view-investment"
        And the page should include optimistic skeleton for "add-investment"
        And the page should include optimistic skeleton for "edit-investment"
        And the page should include optimistic skeleton for "dividend-form"
        And the page should include optimistic skeleton for "settings"

    Scenario: Application shell includes optimistic navigation controller and sidebar hooks
        When I visit "/"
        Then I should see status code 200
        And I should see "navigateWithSkeleton" in the page
        And I should see "showPageSkeleton" in the page
        And I should see "resolveSkeletonTarget" in the page
        And the page should include sidebar nav hook "dashboard"
        And the page should include sidebar nav hook "dividend-graph"
        And the page should include sidebar nav hook "new"
        And the page should include sidebar nav hook "settings"

    # Modern Web Guidance UI Primitives
    Scenario: Application shell uses speculation rules, native popovers, and invoker commands
        When I visit "/"
        Then I should see status code 200
        And the page should contain raw markup 'type="speculationrules"'
        And the page should contain raw markup 'popover="auto"'
        And the page should contain raw markup 'command="toggle-popover"'
        And the page should contain raw markup 'commandfor="new-menu-popover"'
        And the page should contain raw markup 'commandfor="view-menu-popover"'

    Scenario: Application shell renders native confirmation modal dialog
        When I visit "/"
        Then I should see status code 200
        And the page should contain raw markup '<dialog id="confirmDialog"'
        And the page should contain raw markup 'closedby="closerequest"'

    Scenario: Dividend graph uses native modal dialog and accessible collapsible summary
        When I visit "/reports/dividends-chart"
        Then I should see status code 200
        And the page should contain raw markup '<dialog id="dividendModal"'
        And the page should contain raw markup 'closedby="any"'
        And the page should contain raw markup '<span class="collapsible-title">Data Table</span>'
        And the page should not contain raw markup '<h2>Data Table</h2>'

    Scenario: Investment and dividend forms include accessible validation wiring
        Given an investment "Test Investment" with ticker "TEST" exists
        When I visit "/investments/new"
        Then I should see status code 200
        And the page should contain raw markup 'data-error="name-error"'
        And the page should contain raw markup 'class="field-error"'
        When I visit "/dividends/new"
        Then I should see status code 200
        And the page should contain raw markup 'data-error="investment_id-error"'
        And the page should contain raw markup 'class="field-error"'

    # Modern Web Guidance Audit Updates
    Scenario: Responses include default security headers
        When I visit "/"
        Then I should see status code 200
        And the response header "X-Content-Type-Options" should contain "nosniff"
        And the response header "Referrer-Policy" should contain "strict-origin-when-cross-origin"
        And the response header "X-Frame-Options" should contain "DENY"
        And the response header "Content-Security-Policy" should contain "frame-ancestors 'none'"
        And the response header "Cross-Origin-Opener-Policy" should contain "same-origin-allow-popups"
        And the response header "Cross-Origin-Resource-Policy" should contain "same-origin"
        And the response header "Permissions-Policy" should contain "camera=()"
        And the response header "Permissions-Policy" should contain "accelerometer=()"

    Scenario: Document metadata and navigation include skip link and semantic landmarks
        When I visit "/"
        Then I should see status code 200
        And the page should contain raw markup 'viewport-fit=cover'
        And the page should contain raw markup 'name="referrer" content="strict-origin-when-cross-origin"'
        And the page should contain raw markup 'name="text-scale" content="scale"'
        And the page should contain raw markup '<link rel="expect" href="#main-content" blocking="render">'
        And the page should contain raw markup 'fonts/Freexima.woff'
        And the page should not contain raw markup 'fonts.googleapis.com'
        And the page should contain raw markup 'href="#main-content"'
        And the page should contain raw markup '<main id="main-content" tabindex="-1"'
        And the page should contain raw markup 'aria-label="Primary"'
        And the page should contain raw markup 'aria-current="page"'

    Scenario: Yield breakdown print button avoids inline onclick handler
        When I visit "/reports/yield-breakdown"
        Then I should see status code 200
        And the page should contain raw markup 'type="button" data-action="print"'
        And the page should not contain raw markup 'onclick="window.print()"'

    Scenario: Dashboard uses search landmark and sortable table semantics
        Given an investment "Alpha Corp" with ticker "ALPH" exists
        When I visit "/?hide_zero=false&sort=name&dir=asc"
        Then I should see status code 200
        And the page should contain raw markup '<search>'
        And the page should contain raw markup 'scope="col"'
        And the page should contain raw markup 'aria-sort="ascending"'

    Scenario: Dividend graph pins Chart.js with SRI and avoids innerHTML template sinks
        When I visit "/reports/dividends-chart"
        Then I should see status code 200
        And the page should contain raw markup 'chart.js@4.6.2/dist/chart.umd.min.js'
        And the page should contain raw markup 'integrity="sha384-'
        And the page should contain raw markup 'crossorigin="anonymous"'
        And the page should contain raw markup 'referrerpolicy="no-referrer"'
        And the page should contain raw markup 'role="img" aria-label="Dividend income bar chart'
        And the page should not contain raw markup 'modalTableBody.innerHTML'

    Scenario: Admin settings uses nav landmark and focusable scrollspy targets
        When I visit "/settings/"
        Then I should see status code 200
        And the page should contain raw markup '<nav class="settings-nav"'
        And the page should contain raw markup '<section id="sec-currency" tabindex="-1"'
        And the page should contain raw markup '<fieldset class="layout-segmented">'

    Scenario: 404 error page avoids javascript URL and inline onclick handler for navigation
        When I visit "/does-not-exist"
        Then I should see status code 404
        And the page should not contain raw markup 'javascript:history.back()'
        And the page should not contain raw markup 'onclick="history.back()"'
        And the page should contain raw markup 'data-action="history-back"'
