-- Orders placed in one region since a given date
select o.order_id, o.customer_id, o.ordered_at::date as order_date, o.total_amount
from RETAIL.SALES.ORDERS o
where o.ordered_at >= '{{ start_date }}'
  and o.region = :region
  and o.status <> 'CANCELLED'
order by o.total_amount desc
limit 100;
