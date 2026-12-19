-- Monthly sales per product category, compared with the month before
WITH paid_orders AS (
    SELECT
        o.order_id,
        o.customer_id,
        o.region,
        DATE_TRUNC('month', o.ordered_at) AS order_month
    FROM ${db}.${schema}.ORDERS o
    WHERE o.ordered_at BETWEEN '&from_day' AND '&to_day'
        AND o.region IN ({{ regions }})
        AND o.status = 'PAID'
),

line_items AS (
    SELECT
        l.order_id,
        l.product_id,
        l.quantity,
        l.quantity * l.unit_price * (1 - COALESCE(l.discount_rate, 0)) AS net_amount
    FROM ${db}.${schema}.ORDER_LINES l
    WHERE l.quantity > 0
),

products AS (
    SELECT
        p.product_id,
        p.attributes:category.name::STRING AS category,
        p.attributes:brand::STRING AS brand
    FROM ${db}.CATALOG.PRODUCTS p
    QUALIFY ROW_NUMBER() OVER (PARTITION BY p.product_id ORDER BY p.loaded_at DESC) = 1
),

monthly AS (
    SELECT
        po.order_month,
        po.region,
        pr.category,
        COUNT(DISTINCT po.order_id) AS orders,
        COUNT(DISTINCT po.customer_id) AS customers,
        SUM(li.quantity) AS units,
        SUM(li.net_amount) AS revenue
    FROM paid_orders po
    JOIN line_items li ON li.order_id = po.order_id
    LEFT JOIN products pr ON pr.product_id = li.product_id
    GROUP BY po.order_month, po.region, pr.category
    HAVING SUM(li.net_amount) >= $min_revenue
)

SELECT
    m.order_month,
    m.region,
    COALESCE(m.category, 'Unknown') AS category,
    m.orders,
    m.customers,
    m.units,
    ROUND(m.revenue, 2) AS revenue,
    ROUND(m.revenue / NULLIF(m.orders, 0), 2) AS average_order,
    LAG(m.revenue) OVER (PARTITION BY m.region, m.category ORDER BY m.order_month) AS previous_revenue,
    CASE
        WHEN previous_revenue IS NULL THEN 'New'
        WHEN m.revenue > previous_revenue * 1.1 THEN 'Growing'
        WHEN m.revenue < previous_revenue * 0.9 THEN 'Shrinking'
        ELSE 'Steady'
    END AS trend
FROM monthly m
ORDER BY m.order_month, m.region, m.revenue DESC;
