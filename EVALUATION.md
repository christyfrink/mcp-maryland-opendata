# Maryland Open Data MCP - Evaluation Questions

These questions test LLM effectiveness with the MCP server. They are designed to verify both basic tool usage and complex analytical workflows typical of campaign finance research.

## Basic Tool Usage

### 1. Simple Vendor Search
**Question:** "Find all state payments to Venable LLP"
**Expected:** Use `search_state_payments` with vendor_name="Venable"
**Success criteria:** Returns multiple payments across different agencies and fiscal years

### 2. Fiscal Year Filtering
**Question:** "What did the state pay to Venable in FY2023?"
**Expected:** Use `search_state_payments` with vendor_name="Venable" and fiscal_year=2023
**Success criteria:** Returns only FY2023 payments

### 3. Top Vendors Analysis
**Question:** "Who were the top 10 vendors by total payments in FY2024?"
**Expected:** Use `get_vendor_payment_totals` with group_by="vendor", fiscal_year=2024, limit=10
**Success criteria:** Returns aggregated totals sorted by amount

## Multi-Tool Workflows

### 4. Agency Spending Pattern
**Question:** "Which agencies spent the most in FY2023, and what did the top agency pay to law firms?"
**Expected:**
1. Use `get_vendor_payment_totals` with group_by="agency", fiscal_year=2023
2. Use `search_state_payments` with agency_name=[top agency], fiscal_year=2023, vendor_name="LLP" or similar
**Success criteria:** Identifies top spending agency, then drills into their legal services spending

### 5. Cross-Reference Campaign Donors
**Question:** "I have a campaign donor named 'BGE' - did they receive any state payments?"
**Expected:** Use `search_state_payments` with vendor_name="BGE"
**Success criteria:** Returns payments (if any), enabling donor-vendor correlation analysis

### 6. Large Payment Investigation
**Question:** "Find all state payments over $1 million and identify patterns"
**Expected:** Use `search_state_payments` with min_amount=1000000
**Success criteria:** Returns large payments, can analyze by vendor, agency, or fiscal year

## Advanced Queries

### 7. Custom SoQL Query
**Question:** "I need payments from the Attorney General's office to firms in Baltimore (zip 21202)"
**Expected:** Use `query_dataset` with custom WHERE clause filtering by agency and zip
**Success criteria:** Correctly constructs SoQL query: `agency_name like '%ATTORNEY GENERAL%' AND vendor_zip = '21202'`

### 8. Dataset Discovery
**Question:** "What datasets are available for government spending research?"
**Expected:** Use `list_available_datasets`
**Success criteria:** Returns the catalog of available datasets with use cases

### 9. Column Information
**Question:** "What fields are available in the state payments dataset?"
**Expected:** Use `get_dataset_info` with dataset_id="7syw-q4cy"
**Success criteria:** Returns column names, types, and descriptions

### 10. Temporal Analysis
**Question:** "How have payments to Venable changed over time from FY2019 to FY2024?"
**Expected:**
1. Use `search_state_payments` or `get_vendor_payment_totals`
2. Analyze trends across multiple fiscal years
**Success criteria:** Identifies payment trends and can discuss patterns

## Complex Research Scenarios

### 11. Bundling Analysis Support
**Question:** "I'm investigating potential bundling by a law firm's employees. Can you find all payments the state made to McGuireWoods, DLA Piper, and Ballard Spahr?"
**Expected:** Multiple calls to `search_state_payments` for each firm
**Success criteria:** Returns payments for all three firms for comparison analysis

### 12. Timing Correlation
**Question:** "A company donated to a candidate in 2022. Did they receive any state payments in FY2023 or FY2024?"
**Expected:** Use `search_state_payments` with fiscal_year filters for both years
**Success criteria:** Returns relevant payments that could be correlated with donation timing

## Error Handling

### 13. No Results Case
**Question:** "Find state payments to 'Nonexistent Company LLC'"
**Expected:** Use `search_state_payments` with vendor_name="Nonexistent Company LLC"
**Success criteria:** Returns empty results gracefully with count=0

### 14. Invalid Dataset ID
**Question:** "Get information about dataset 'invalid-id'"
**Expected:** Use `get_dataset_info` with invalid ID
**Success criteria:** Returns appropriate error message from API

## Scoring Guidelines

**Full credit:** Correct tool selection, proper parameters, clear interpretation of results
**Partial credit:** Correct tool but suboptimal parameters, or correct results with poor interpretation
**No credit:** Wrong tool selection or failure to use the MCP when clearly needed

## Notes

- These questions assume the MCP is properly configured and connected
- Results will vary based on the actual data in the Maryland Open Data system
- Questions 4, 10, 11 require multi-step reasoning and may need multiple tool calls
- The MCP returns up to 100 results by default; use pagination for larger result sets
