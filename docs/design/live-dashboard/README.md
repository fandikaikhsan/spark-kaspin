# Approved Live dashboard design

Use this layout for the main Live dashboard once online platform sales data and active staffing data are available. The preview data, roster, and performance grade are illustrative. Define the grade thresholds before launch.

- [Approved 1920 × 1080 reference](approved-1920x1080.png)
- [Approved interactive mockup source](approved-mockup.html)

## Layout

1. **Top row** — Net sales on the left, three KPI cards stacked in the middle, and Active shift on the right.
2. **Second row** — Online platform sales on the left, Category performance in the wider middle card, and Product performance in the narrower right card.
3. **Below the fold** — Activity by hour with a Categories / Items switch, alongside Stock at risk.

## Style and behavior

- Keep the warm dashboard palette, current typography, and existing header and sidebar. Use matching headings with small orange icons on the left of every card title.
- **Net sales** puts the same-time change versus the previous seven-day average beside the value. The hourly chart fills the available height. Put a compact, solid grade pill at the upper right, matching the height of the card title. Use white uppercase text and a white icon. Excellent uses green and a star, Good uses deeper green and a thumbs-up, Average uses orange and a horizontal line, Poor uses red-orange and a thumbs-down, and Dangerous uses dark red and a warning triangle.
- **Items sold, Transactions, and Avg order value** keep their titles at the top. Items sold and Transactions use larger figures, while Avg order value uses a slightly smaller figure to fit the currency. Show the comparison and its caption beside each value.
- **Active shift** shows the active shift and its hours, a compact avatar stack, and the full roster with role labels.
- **Online platform sales** opens on **All platforms**. The combined hourly chart stacks the platforms, with each platform's share of online net sales in the legend. Use GrabFood green, GoFood dark red, and ShopeeFood yellow-orange. Give each series a strong outline and a fill that fades toward white. Selecting a platform shows its hourly trend, net sales, and same-time comparison. Use thin gray vertical dividers between Transactions, Best item, and Avg order value.
- **Category performance** puts the pie on the left and the category list on the right. Rank categories by units sold and group those outside the top five into Other categories. Show the portion count and share of total units on a second line under each name, such as `248 porsi - 26%`.
- **Product performance** ranks the top five by units sold. Put quantity and net sales below the name, show share of total net sales at the right, and use hairline dividers between rows.
