/*
  Customer profile: contact details, orders, spending, service and segments.
  An invented example. The tables do not exist.
*/
WITH params AS (
    SELECT
        TO_DATE('<% as_of_day %>') AS as_of_day,
        DATEADD('month', -{{ window.months }}, TO_DATE('<% as_of_day %>')) AS window_start,
        :min_orders AS min_orders,
        $vip_spend AS vip_spend
),

countries AS (
    SELECT
        c.country_code,
        c.country_name,
        CASE
            WHEN c.country_code IN (
                'AT', 'BE', 'DE', 'DK', 'ES', 'FI', 'FR',
                'IE', 'IT', 'LU', 'NL', 'NO', 'PT', 'SE'
            )
            THEN 'Europe'
            WHEN c.country_code IN ('CA', 'MX', 'US')
            THEN 'North America'
            WHEN c.country_code IN ('AU', 'IN', 'JP', 'NZ', 'SG')
            THEN 'Asia Pacific'
            ELSE 'Other'
        END AS market,
        r.rate AS exchange_rate
    FROM REFERENCE_DB.GEO.COUNTRIES c
    LEFT JOIN REFERENCE_DB.GEO.EXCHANGE_RATES r
        ON r.from_currency = c.currency_code
        AND r.to_currency = '&{currency}'
    QUALIFY ROW_NUMBER() OVER (PARTITION BY c.country_code ORDER BY r.rate_date DESC) = 1
),

customers_latest AS (
    SELECT
        c.*
    FROM STATIC_DB.SCHEMA_DB.CUSTOMERS c
    CROSS JOIN params p
    WHERE c.created_at <= p.as_of_day
        AND COALESCE(c.is_internal, FALSE) = FALSE
        AND c.email NOT ILIKE ANY ('%@example.com', '%+qa@%')
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY c.customer_id
        ORDER BY c.updated_at DESC, c.loaded_at DESC
    ) = 1
),

customer_names AS (
    SELECT
        customer_id,
        cleaned_name,
        CASE
            WHEN REGEXP_LIKE(cleaned_name, '^(dr|prof|sir)[. ].*', 'i')
            THEN INITCAP(REGEXP_SUBSTR(cleaned_name, '^[a-z]+', 1, 1, 'i'))
            ELSE NULL
        END AS title,
        SPLIT_PART(cleaned_name, ' ', 1) AS first_word,
        SPLIT_PART(cleaned_name, ' ', -1) AS last_word,
        CASE
            WHEN ARRAY_SIZE(SPLIT(cleaned_name, ' ')) >= 3
            THEN REGEXP_REPLACE(cleaned_name, '^\\S+\\s+|\\s+\\S+$', '')
            ELSE NULL
        END AS middle_words
    FROM (
        SELECT
            customer_id,
            TRIM(
                REGEXP_REPLACE(
                    REPLACE(
                        COALESCE(full_name, first_name || ' ' || last_name),
                        CHR(9),
                        ' '
                    ),
                    '\\s{2,}',
                    ' '
                )
            ) AS cleaned_name
        FROM customers_latest
    ) n
    WHERE cleaned_name <> ''
),

phones AS (
    SELECT
        x.customer_id,
        COUNT(DISTINCT x.phone_number) AS phone_count,
        LISTAGG(
            DISTINCT
            COALESCE(
                NULLIF(
                    REGEXP_REPLACE(x.phone_number, '[^0-9+]', ''),
                    ''
                ),
                'unknown'
            ),
            '; '
        ) WITHIN GROUP (
            ORDER BY
                COALESCE(
                    NULLIF(
                        REGEXP_REPLACE(x.phone_number, '[^0-9+]', ''),
                        ''
                    ),
                    'unknown'
                )
        ) AS all_phones,
        MAX(
            CASE
                WHEN x.is_primary THEN REGEXP_REPLACE(x.phone_number, '[^0-9+]', '')
                ELSE NULL
            END
        ) AS primary_phone,
        MAX(x.updated_at) AS phones_updated_at
    FROM STATIC_DB.SCHEMA_DB.CUSTOMER_PHONES x
    INNER JOIN customers_latest c
        ON c.customer_id = x.customer_id
    WHERE x.phone_number IS NOT NULL
        AND x.deleted_at IS NULL
    GROUP BY x.customer_id
),

emails AS (
    SELECT
        x.customer_id,
        COUNT(DISTINCT x.email_address) AS email_count,
        LISTAGG(
            DISTINCT
            COALESCE(
                NULLIF(
                    LOWER(TRIM(x.email_address)),
                    ''
                ),
                'unknown'
            ),
            '; '
        ) WITHIN GROUP (
            ORDER BY
                COALESCE(
                    NULLIF(
                        LOWER(TRIM(x.email_address)),
                        ''
                    ),
                    'unknown'
                )
        ) AS all_emails,
        MAX(
            CASE
                WHEN x.is_primary THEN LOWER(TRIM(x.email_address))
                ELSE NULL
            END
        ) AS primary_email,
        MAX(x.updated_at) AS emails_updated_at
    FROM STATIC_DB.SCHEMA_DB.CUSTOMER_EMAILS x
    INNER JOIN customers_latest c
        ON c.customer_id = x.customer_id
    WHERE x.email_address IS NOT NULL
        AND x.deleted_at IS NULL
    GROUP BY x.customer_id
),

handles AS (
    SELECT
        x.customer_id,
        COUNT(DISTINCT x.social_handle) AS handle_count,
        LISTAGG(
            DISTINCT
            COALESCE(
                NULLIF(
                    LTRIM(LOWER(x.social_handle), '@'),
                    ''
                ),
                'unknown'
            ),
            '; '
        ) WITHIN GROUP (
            ORDER BY
                COALESCE(
                    NULLIF(
                        LTRIM(LOWER(x.social_handle), '@'),
                        ''
                    ),
                    'unknown'
                )
        ) AS all_handles,
        MAX(
            CASE
                WHEN x.is_primary THEN LTRIM(LOWER(x.social_handle), '@')
                ELSE NULL
            END
        ) AS primary_handle,
        MAX(x.updated_at) AS handles_updated_at
    FROM STATIC_DB.SCHEMA_DB.CUSTOMER_HANDLES x
    INNER JOIN customers_latest c
        ON c.customer_id = x.customer_id
    WHERE x.social_handle IS NOT NULL
        AND x.deleted_at IS NULL
    GROUP BY x.customer_id
),

addresses AS (
    SELECT
        a.customer_id,
        a.city,
        a.country_code,
        k.market,
        CASE
            WHEN a.country_code = 'US'
            THEN LEFT(REGEXP_REPLACE(a.postal_code, '[^0-9]', ''), 5)
            WHEN a.country_code IN ('CA', 'GB')
            THEN UPPER(REPLACE(a.postal_code, ' ', ''))
            WHEN a.country_code = 'NL'
                AND LENGTH(REPLACE(a.postal_code, ' ', '')) = 6
            THEN LEFT(a.postal_code, 4)
                || ' '
                || UPPER(RIGHT(a.postal_code, 2))
            ELSE TRIM(a.postal_code)
        END AS postal_code,
        CONCAT_WS(
            ', ',
            NULLIF(TRIM(a.street), ''),
            NULLIF(TRIM(a.city), ''),
            NULLIF(TRIM(k.country_name), '')
        ) AS one_line_address
    FROM STATIC_DB.SCHEMA_DB.ADDRESSES a
    LEFT JOIN countries k
        ON k.country_code = a.country_code
    WHERE a.address_type = 'SHIPPING'
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY a.customer_id
        ORDER BY a.is_default DESC, a.updated_at DESC
    ) = 1
),

orders_in_window AS (
    SELECT
        o.order_id,
        o.customer_id,
        o.store_id,
        o.ordered_at,
        o.sales_channel,
        o.status,
        o.total_amount * COALESCE(k.exchange_rate, 1) AS order_amount
    FROM STATIC_DB.SCHEMA_DB.ORDERS o
    CROSS JOIN params p
    LEFT JOIN countries k
        ON k.country_code = o.country_code
    WHERE o.ordered_at >= p.window_start
        AND o.ordered_at < DATEADD('day', 1, p.as_of_day)
        AND o.status NOT IN ('CANCELLED', 'FAILED')
        AND o.sales_channel IN ({{ channels }}) -- web, app, shop
),

order_totals AS (
    SELECT
        customer_id,
        COUNT(*) AS order_count,
        SUM(order_amount) AS total_spend,
        AVG(order_amount) AS average_spend,
        MEDIAN(order_amount) AS median_spend,
        MIN(ordered_at) AS first_order_at,
        MAX(ordered_at) AS last_order_at,
        COUNT_IF(MONTH(ordered_at) = 1) AS orders_jan,
        COUNT_IF(MONTH(ordered_at) = 2) AS orders_feb,
        COUNT_IF(MONTH(ordered_at) = 3) AS orders_mar,
        COUNT_IF(MONTH(ordered_at) = 4) AS orders_apr,
        COUNT_IF(MONTH(ordered_at) = 5) AS orders_may,
        COUNT_IF(MONTH(ordered_at) = 6) AS orders_jun,
        COUNT_IF(MONTH(ordered_at) = 7) AS orders_jul,
        COUNT_IF(MONTH(ordered_at) = 8) AS orders_aug,
        COUNT_IF(MONTH(ordered_at) = 9) AS orders_sep,
        COUNT_IF(MONTH(ordered_at) = 10) AS orders_oct,
        COUNT_IF(MONTH(ordered_at) = 11) AS orders_nov,
        COUNT_IF(MONTH(ordered_at) = 12) AS orders_dec,
        SUM(IFF(MONTH(ordered_at) = 1, order_amount, 0)) AS spend_jan,
        SUM(IFF(MONTH(ordered_at) = 2, order_amount, 0)) AS spend_feb,
        SUM(IFF(MONTH(ordered_at) = 3, order_amount, 0)) AS spend_mar,
        SUM(IFF(MONTH(ordered_at) = 4, order_amount, 0)) AS spend_apr,
        SUM(IFF(MONTH(ordered_at) = 5, order_amount, 0)) AS spend_may,
        SUM(IFF(MONTH(ordered_at) = 6, order_amount, 0)) AS spend_jun,
        SUM(IFF(MONTH(ordered_at) = 7, order_amount, 0)) AS spend_jul,
        SUM(IFF(MONTH(ordered_at) = 8, order_amount, 0)) AS spend_aug,
        SUM(IFF(MONTH(ordered_at) = 9, order_amount, 0)) AS spend_sep,
        SUM(IFF(MONTH(ordered_at) = 10, order_amount, 0)) AS spend_oct,
        SUM(IFF(MONTH(ordered_at) = 11, order_amount, 0)) AS spend_nov,
        SUM(IFF(MONTH(ordered_at) = 12, order_amount, 0)) AS spend_dec
    FROM orders_in_window
    GROUP BY customer_id
),

order_gaps AS (
    SELECT
        customer_id,
        AVG(days_since_previous) AS average_gap_days,
        MAX(days_since_previous) AS longest_gap_days
    FROM (
        SELECT
            customer_id,
            DATEDIFF(
                'day',
                LAG(ordered_at) OVER (PARTITION BY customer_id ORDER BY ordered_at),
                ordered_at
            ) AS days_since_previous
        FROM orders_in_window
    ) g
    WHERE days_since_previous IS NOT NULL
    GROUP BY customer_id
),

category_lines AS (
    SELECT
        o.customer_id,
        COALESCE(pr.attributes:category.name::STRING, 'Unknown') AS category,
        SUM(l.quantity) AS units,
        SUM(l.quantity * l.unit_price * (1 - COALESCE(l.discount_rate, 0))) AS net_amount
    FROM orders_in_window o
    INNER JOIN STATIC_DB.SCHEMA_DB.ORDER_LINES l
        ON l.order_id = o.order_id
    LEFT JOIN STATIC_DB.CATALOG.PRODUCTS pr
        ON pr.product_id = l.product_id
    WHERE l.quantity > 0
    GROUP BY o.customer_id, COALESCE(pr.attributes:category.name::STRING, 'Unknown')
),

category_spend AS (
    SELECT
        customer_id,
        SUM(
            CASE
                WHEN category = 'Bakery' THEN net_amount
                ELSE 0
            END
        ) AS bakery_spend,
        SUM(IFF(category = 'Bakery', units, 0)) AS bakery_units,
        SUM(
            CASE
                WHEN category = 'Beauty' THEN net_amount
                ELSE 0
            END
        ) AS beauty_spend,
        SUM(IFF(category = 'Beauty', units, 0)) AS beauty_units,
        SUM(
            CASE
                WHEN category = 'Books' THEN net_amount
                ELSE 0
            END
        ) AS books_spend,
        SUM(IFF(category = 'Books', units, 0)) AS books_units,
        SUM(
            CASE
                WHEN category = 'Clothing' THEN net_amount
                ELSE 0
            END
        ) AS clothing_spend,
        SUM(IFF(category = 'Clothing', units, 0)) AS clothing_units,
        SUM(
            CASE
                WHEN category = 'Electronics' THEN net_amount
                ELSE 0
            END
        ) AS electronics_spend,
        SUM(IFF(category = 'Electronics', units, 0)) AS electronics_units,
        SUM(
            CASE
                WHEN category = 'Furniture' THEN net_amount
                ELSE 0
            END
        ) AS furniture_spend,
        SUM(IFF(category = 'Furniture', units, 0)) AS furniture_units,
        SUM(
            CASE
                WHEN category = 'Garden' THEN net_amount
                ELSE 0
            END
        ) AS garden_spend,
        SUM(IFF(category = 'Garden', units, 0)) AS garden_units,
        SUM(
            CASE
                WHEN category = 'Grocery' THEN net_amount
                ELSE 0
            END
        ) AS grocery_spend,
        SUM(IFF(category = 'Grocery', units, 0)) AS grocery_units,
        SUM(
            CASE
                WHEN category = 'Music' THEN net_amount
                ELSE 0
            END
        ) AS music_spend,
        SUM(IFF(category = 'Music', units, 0)) AS music_units,
        SUM(
            CASE
                WHEN category = 'Office' THEN net_amount
                ELSE 0
            END
        ) AS office_spend,
        SUM(IFF(category = 'Office', units, 0)) AS office_units,
        SUM(
            CASE
                WHEN category = 'Pets' THEN net_amount
                ELSE 0
            END
        ) AS pets_spend,
        SUM(IFF(category = 'Pets', units, 0)) AS pets_units,
        SUM(
            CASE
                WHEN category = 'Shoes' THEN net_amount
                ELSE 0
            END
        ) AS shoes_spend,
        SUM(IFF(category = 'Shoes', units, 0)) AS shoes_units,
        SUM(
            CASE
                WHEN category = 'Sports' THEN net_amount
                ELSE 0
            END
        ) AS sports_spend,
        SUM(IFF(category = 'Sports', units, 0)) AS sports_units,
        SUM(
            CASE
                WHEN category = 'Toys' THEN net_amount
                ELSE 0
            END
        ) AS toys_spend,
        SUM(IFF(category = 'Toys', units, 0)) AS toys_units,
        SUM(
            CASE
                WHEN category = 'Travel' THEN net_amount
                ELSE 0
            END
        ) AS travel_spend,
        SUM(IFF(category = 'Travel', units, 0)) AS travel_units
    FROM category_lines
    GROUP BY customer_id
),

favourite_category AS (
    SELECT
        customer_id,
        category AS favourite,
        net_amount / NULLIF(SUM(net_amount) OVER (PARTITION BY customer_id), 0) AS favourite_share
    FROM category_lines
    QUALIFY RANK() OVER (PARTITION BY customer_id ORDER BY net_amount DESC, category) = 1
),

payments AS (
    SELECT
        o.customer_id,
        COUNT(DISTINCT y.payment_method) AS methods_used,
        COUNT_IF(y.status = 'DECLINED') AS declined_payments,
        MODE(y.payment_method) AS usual_method,
        SUM(IFF(y.payment_method = 'GIFT_CARD', y.amount, 0)) AS gift_card_amount
    FROM STATIC_DB.SCHEMA_DB.PAYMENTS y
    INNER JOIN orders_in_window o
        ON o.order_id = y.order_id
    GROUP BY o.customer_id
),

shipping AS (
    SELECT
        o.customer_id,
        AVG(DATEDIFF('hour', s.shipped_at, s.delivered_at)) / 24 AS average_delivery_days,
        COUNT_IF(s.delivered_at > s.promised_at) AS late_deliveries,
        COUNT_IF(s.delivered_at IS NULL) AS open_deliveries,
        LISTAGG(DISTINCT s.carrier, ', ') WITHIN GROUP (ORDER BY s.carrier) AS carriers
    FROM STATIC_DB.SCHEMA_DB.SHIPMENTS s
    INNER JOIN orders_in_window o
        ON o.order_id = s.order_id
    GROUP BY o.customer_id
),

returns AS (
    SELECT
        o.customer_id,
        COUNT(DISTINCT t.return_id) AS return_count,
        SUM(t.refund_amount) AS refund_amount,
        COUNT_IF(
            CASE
                WHEN t.reason ILIKE '%size%' OR t.reason ILIKE '%fit%' THEN TRUE
                ELSE FALSE
            END
        ) AS size_returns,
        COUNT_IF(REGEXP_LIKE(t.reason, '.*(broken|damaged|faulty).*', 'i')) AS damage_returns
    FROM STATIC_DB.SCHEMA_DB.RETURNS t
    INNER JOIN orders_in_window o
        ON o.order_id = t.order_id
    GROUP BY o.customer_id
),

web_activity AS (
    SELECT
        e.customer_id,
        COUNT(DISTINCT e.session_id) AS sessions,
        COUNT_IF(e.event_name = 'product_view') AS product_views,
        COUNT_IF(e.event_name = 'add_to_cart') AS cart_adds,
        COUNT_IF(e.event_name = 'search') AS searches,
        COUNT(DISTINCT f.value:sku::STRING) AS products_seen,
        MAX(e.payload:device.type::STRING) AS device_type
    FROM STATIC_DB.SCHEMA_DB.WEB_EVENTS e
    CROSS JOIN params p
    LEFT JOIN LATERAL FLATTEN(INPUT => e.payload:items, OUTER => TRUE) f
    WHERE e.event_at >= p.window_start
        AND e.customer_id IS NOT NULL
        AND NOT COALESCE(e.payload:is_bot::BOOLEAN, FALSE)
    GROUP BY e.customer_id
),

support AS (
    SELECT
        t.customer_id,
        COUNT(*) AS ticket_count,
        COUNT_IF(t.closed_at IS NULL) AS open_tickets,
        AVG(t.satisfaction_score) AS satisfaction,
        MAX_BY(t.topic, t.opened_at) AS latest_topic
    FROM STATIC_DB.SUPPORT.TICKETS t
    CROSS JOIN params p
    WHERE t.opened_at >= p.window_start
    GROUP BY t.customer_id
),

loyalty AS (
    SELECT
        customer_id,
        SUM(IFF(movement = 'EARN', points, 0)) AS points_earned,
        SUM(IFF(movement = 'SPEND', points, 0)) AS points_spent,
        SUM(IFF(movement = 'EARN', points, -points)) AS points_balance
    FROM (
        SELECT customer_id, movement, points
        FROM STATIC_DB.SCHEMA_DB.LOYALTY_POINTS
        UNION ALL
        SELECT customer_id, movement, points
        FROM STATIC_DB.SCHEMA_DB.LOYALTY_POINTS_ARCHIVE
    ) m
    GROUP BY customer_id
),

scores AS (
    SELECT
        t.customer_id,
        NTILE(5) OVER (ORDER BY t.last_order_at) AS recency_score,
        NTILE(5) OVER (ORDER BY t.order_count) AS frequency_score,
        NTILE(5) OVER (ORDER BY t.total_spend) AS spend_score,
        DATEDIFF('day', t.last_order_at, p.as_of_day) AS days_since_order
    FROM order_totals t
    CROSS JOIN params p
    WHERE t.order_count >= p.min_orders
),

segments AS (
    SELECT
        s.*,
        CASE
            WHEN t.total_spend >= p.vip_spend AND s.recency_score >= 4
            THEN 'VIP'
            WHEN s.recency_score >= 4 AND s.frequency_score >= 4
            THEN 'Loyal'
            WHEN s.recency_score >= 4 AND s.frequency_score <= 2
            THEN 'New'
            WHEN s.recency_score <= 2 AND s.spend_score >= 4
            THEN 'At risk'
            WHEN s.days_since_order > 180
            THEN 'Lapsed'
            ELSE 'Regular'
        END AS segment
    FROM scores s
    INNER JOIN order_totals t
        ON t.customer_id = s.customer_id
    CROSS JOIN params p
)

SELECT
    c.customer_id,
    n.cleaned_name AS customer_name,
    n.title,
    n.first_word AS first_name,
    n.middle_words AS middle_name,
    n.last_word AS last_name,
    e.primary_email,
    e.all_emails,
    ph.primary_phone,
    ph.all_phones,
    h.all_handles,
    a.one_line_address,
    a.postal_code,
    a.market,
    g.segment,
    g.recency_score,
    g.frequency_score,
    g.spend_score,
    g.days_since_order,
    t.order_count,
    ROUND(t.total_spend, 2) AS total_spend,
    ROUND(t.average_spend, 2) AS average_spend,
    t.first_order_at,
    t.last_order_at,
    ROUND(gp.average_gap_days, 1) AS average_gap_days,
    gp.longest_gap_days,
    t.orders_jan,
    t.orders_feb,
    t.orders_mar,
    t.orders_apr,
    t.orders_may,
    t.orders_jun,
    t.orders_jul,
    t.orders_aug,
    t.orders_sep,
    t.orders_oct,
    t.orders_nov,
    t.orders_dec,
    ROUND(t.spend_jan, 2) AS spend_jan,
    ROUND(t.spend_feb, 2) AS spend_feb,
    ROUND(t.spend_mar, 2) AS spend_mar,
    ROUND(t.spend_apr, 2) AS spend_apr,
    ROUND(t.spend_may, 2) AS spend_may,
    ROUND(t.spend_jun, 2) AS spend_jun,
    ROUND(t.spend_jul, 2) AS spend_jul,
    ROUND(t.spend_aug, 2) AS spend_aug,
    ROUND(t.spend_sep, 2) AS spend_sep,
    ROUND(t.spend_oct, 2) AS spend_oct,
    ROUND(t.spend_nov, 2) AS spend_nov,
    ROUND(t.spend_dec, 2) AS spend_dec,
    fc.favourite AS favourite_category,
    ROUND(100 * fc.favourite_share, 1) AS favourite_percent,
    COALESCE(cs.bakery_spend, 0) AS bakery_spend,
    COALESCE(cs.bakery_units, 0) AS bakery_units,
    COALESCE(cs.beauty_spend, 0) AS beauty_spend,
    COALESCE(cs.beauty_units, 0) AS beauty_units,
    COALESCE(cs.books_spend, 0) AS books_spend,
    COALESCE(cs.books_units, 0) AS books_units,
    COALESCE(cs.clothing_spend, 0) AS clothing_spend,
    COALESCE(cs.clothing_units, 0) AS clothing_units,
    COALESCE(cs.electronics_spend, 0) AS electronics_spend,
    COALESCE(cs.electronics_units, 0) AS electronics_units,
    COALESCE(cs.furniture_spend, 0) AS furniture_spend,
    COALESCE(cs.furniture_units, 0) AS furniture_units,
    COALESCE(cs.garden_spend, 0) AS garden_spend,
    COALESCE(cs.garden_units, 0) AS garden_units,
    COALESCE(cs.grocery_spend, 0) AS grocery_spend,
    COALESCE(cs.grocery_units, 0) AS grocery_units,
    COALESCE(cs.music_spend, 0) AS music_spend,
    COALESCE(cs.music_units, 0) AS music_units,
    COALESCE(cs.office_spend, 0) AS office_spend,
    COALESCE(cs.office_units, 0) AS office_units,
    COALESCE(cs.pets_spend, 0) AS pets_spend,
    COALESCE(cs.pets_units, 0) AS pets_units,
    COALESCE(cs.shoes_spend, 0) AS shoes_spend,
    COALESCE(cs.shoes_units, 0) AS shoes_units,
    COALESCE(cs.sports_spend, 0) AS sports_spend,
    COALESCE(cs.sports_units, 0) AS sports_units,
    COALESCE(cs.toys_spend, 0) AS toys_spend,
    COALESCE(cs.toys_units, 0) AS toys_units,
    COALESCE(cs.travel_spend, 0) AS travel_spend,
    COALESCE(cs.travel_units, 0) AS travel_units,
    y.usual_method,
    COALESCE(y.declined_payments, 0) AS declined_payments,
    y.gift_card_amount,
    sh.average_delivery_days,
    COALESCE(sh.late_deliveries, 0) AS late_deliveries,
    sh.carriers,
    COALESCE(r.return_count, 0) AS return_count,
    COALESCE(r.refund_amount, 0) AS refund_amount,
    ROUND(r.return_count / NULLIF(t.order_count, 0), 3) AS return_rate,
    w.sessions,
    w.product_views,
    w.cart_adds,
    w.products_seen,
    w.device_type,
    COALESCE(u.ticket_count, 0) AS ticket_count,
    u.satisfaction,
    u.latest_topic,
    COALESCE(l.points_balance, 0) AS points_balance,
    GREATEST(c.updated_at, e.emails_updated_at, ph.phones_updated_at) AS profile_updated_at,
    '{team_name}' AS prepared_for,
    p.as_of_day
FROM customers_latest c
CROSS JOIN params p
INNER JOIN order_totals t
    ON t.customer_id = c.customer_id
INNER JOIN segments g
    ON g.customer_id = c.customer_id
LEFT JOIN customer_names n
    ON n.customer_id = c.customer_id
LEFT JOIN emails e
    ON e.customer_id = c.customer_id
LEFT JOIN phones ph
    ON ph.customer_id = c.customer_id
LEFT JOIN handles h
    ON h.customer_id = c.customer_id
LEFT JOIN addresses a
    ON a.customer_id = c.customer_id
LEFT JOIN order_gaps gp
    ON gp.customer_id = c.customer_id
LEFT JOIN favourite_category fc
    ON fc.customer_id = c.customer_id
LEFT JOIN category_spend cs
    ON cs.customer_id = c.customer_id
LEFT JOIN payments y
    ON y.customer_id = c.customer_id
LEFT JOIN shipping sh
    ON sh.customer_id = c.customer_id
LEFT JOIN returns r
    ON r.customer_id = c.customer_id
LEFT JOIN web_activity w
    ON w.customer_id = c.customer_id
LEFT JOIN support u
    ON u.customer_id = c.customer_id
LEFT JOIN loyalty l
    ON l.customer_id = c.customer_id
WHERE (
        e.primary_email IS NOT NULL
        OR ph.primary_phone IS NOT NULL
    )
    AND COALESCE(a.market, 'Other') IN ({{ markets }})
ORDER BY
    g.segment,
    t.total_spend DESC,
    c.customer_id;
