// Raw SQL Queries stored for the Query Engine browser interface
const SQL_QUERIES = {
    kpis: {
        sql: `SELECT 
    (SELECT COUNT(*) FROM customers) as total_customers,
    (SELECT COUNT(*) FROM orders WHERE status = 'Completed') as total_orders,
    (SELECT SUM(quantity * unit_price) FROM order_items oi 
     JOIN orders o ON oi.order_id = o.id 
     WHERE o.status = 'Completed') as total_revenue,
    (SELECT COUNT(*) FROM products WHERE stock_quantity < 30) as low_stock_alerts`,
        desc: "Aggregates core key performance indicators (KPIs) in a single fast execution block using independent subqueries."
    },
    revenue: {
        sql: `SELECT 
    order_date::date as date, -- SQLite uses: DATE(order_date)
    ROUND(SUM(oi.quantity * oi.unit_price), 2) as daily_revenue,
    ROUND(SUM(SUM(oi.quantity * oi.unit_price)) OVER (
        ORDER BY order_date::date
    ), 2) as cumulative_revenue
    FROM orders o
    JOIN order_items oi ON o.id = oi.order_id
    WHERE o.status = 'Completed'
    GROUP BY order_date::date
    ORDER BY date;`,
        desc: "Computes daily revenue alongside a running cumulative summation using the SUM() window function ordered chronologically. Ideal for tracking growth velocities."
    },
    categories: {
        sql: `WITH CategorySales AS (
    SELECT 
        p.category,
        SUM(oi.quantity * oi.unit_price) as category_revenue,
        COUNT(DISTINCT o.id) as total_orders
    FROM order_items oi
    JOIN products p ON oi.product_id = p.id
    JOIN orders o ON oi.order_id = o.id
    WHERE o.status = 'Completed'
    GROUP BY p.category
),
TotalSales AS (
    SELECT SUM(category_revenue) as global_revenue FROM CategorySales
)
SELECT 
    c.category,
    ROUND(c.category_revenue, 2) as category_revenue,
    c.total_orders,
    ROUND((c.category_revenue / t.global_revenue) * 100, 2) as market_share_percentage
FROM CategorySales c, TotalSales t
ORDER BY category_revenue DESC;`,
        desc: "Uses Common Table Expressions (CTEs) to segment sales revenue by product category, calculate transactional volume, and divide against global revenue to yield market share percentages."
    },
    products: {
        sql: `SELECT 
    p.name,
    p.category,
    SUM(oi.quantity) as total_units_sold,
    ROUND(SUM(oi.quantity * oi.unit_price), 2) as total_revenue
FROM order_items oi
JOIN products p ON oi.product_id = p.id
JOIN orders o ON oi.order_id = o.id
WHERE o.status = 'Completed'
GROUP BY p.id, p.name, p.category
ORDER BY total_revenue DESC
LIMIT 5;`,
        desc: "Performs table joins and groups orders by product ID to identify top 5 generating lines, ranked by revenue."
    },
    cohort: {
        sql: `WITH Cohorts AS (
    SELECT 
        id as customer_id,
        to_char(created_at, 'YYYY-MM') as cohort_month -- SQLite: strftime('%Y-%m', created_at)
    FROM customers
),
Activity AS (
    SELECT 
        customer_id,
        to_char(order_date, 'YYYY-MM') as order_month
    FROM orders
    WHERE status = 'Completed'
),
CohortSizes AS (
    SELECT cohort_month, COUNT(DISTINCT customer_id) as cohort_size
    FROM Cohorts
    GROUP BY cohort_month
),
Retention AS (
    SELECT 
        ch.cohort_month,
        a.order_month,
        COUNT(DISTINCT a.customer_id) as active_customers
    FROM Cohorts ch
    JOIN Activity a ON ch.customer_id = a.customer_id
    GROUP BY ch.cohort_month, a.order_month
)
SELECT 
    r.cohort_month,
    cs.cohort_size,
    r.order_month,
    r.active_customers,
    ROUND((r.active_customers::numeric / cs.cohort_size) * 100, 2) as retention_rate
FROM Retention r
JOIN CohortSizes cs ON r.cohort_month = cs.cohort_month
ORDER BY r.cohort_month, r.order_month;`,
        desc: "Advanced Customer Cohort Retention matrix. Groups customers into monthly acquisition cohorts and measures the percentage that execute additional 'Completed' transactions in each subsequent calendar month."
    }
};

// Global variables for active Chart.js instances to destroy/recreate on refresh
let trendChart = null;
let categoryChart = null;

document.addEventListener("DOMContentLoaded", () => {
    initTabs();
    initQueryBrowser();
    fetchAnalytics();
    
    // Bind buttons
    document.getElementById("btn-seed").addEventListener("click", triggerETLSeeding);
});

// Tab Navigation logic
function initTabs() {
    const navItems = document.querySelectorAll(".nav-item");
    const tabContents = document.querySelectorAll(".tab-content");

    navItems.forEach(item => {
        item.addEventListener("click", (e) => {
            e.preventDefault();
            const tabId = item.getAttribute("data-tab");
            
            navItems.forEach(nav => nav.classList.remove("active"));
            item.classList.add("active");
            
            tabContents.forEach(tab => {
                tab.classList.remove("active-tab");
                if (tab.id === `tab-${tabId}`) {
                    tab.classList.add("active-tab");
                }
            });
        });
    });
}

// SQL Query Browser logic
function initQueryBrowser() {
    const buttons = document.querySelectorAll(".query-select-btn");
    const codeDisplay = document.getElementById("code-display");
    const queryDesc = document.getElementById("query-desc");
    const copyBtn = document.querySelector(".copy-query-btn");

    function displayQuery(queryId) {
        const queryData = SQL_QUERIES[queryId];
        if (queryData) {
            codeDisplay.textContent = queryData.sql;
            queryDesc.textContent = queryData.desc;
        }
    }

    buttons.forEach(btn => {
        btn.addEventListener("click", () => {
            buttons.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            displayQuery(btn.getAttribute("data-query-id"));
        });
    });

    // Copy to clipboard
    copyBtn.addEventListener("click", () => {
        navigator.clipboard.writeText(codeDisplay.textContent).then(() => {
            copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
            setTimeout(() => {
                copyBtn.innerHTML = '<i class="fa-regular fa-copy"></i> Copy Query';
            }, 2000);
        });
    });

    // Display default
    displayQuery("kpis");
}

// Core Data Fetch & Visualization Rendering
async function fetchAnalytics() {
    updateDbStatus("Connecting...", "connecting");
    try {
        const response = await fetch("/api/analytics");
        if (!response.ok) throw new Error("HTTP error " + response.status);
        const data = await response.json();
        
        // Update DB Status Badge
        const healthResponse = await fetch("/api/health");
        const healthData = await healthResponse.json();
        updateDbStatus(`Healthy (${healthData.database_type})`, "healthy");
        
        // Populate fields
        populateKPIs(data.kpis);
        renderRevenueTrendChart(data.daily_revenue);
        renderCategoryShareChart(data.categories);
        populateTopProductsTable(data.top_products);
        populateGeoSalesTable(data.geo_sales);
        renderCohortMatrix(data.cohorts);
        
        document.getElementById("sync-time").textContent = new Date().toLocaleTimeString();
    } catch (err) {
        console.error("Dashboard render failed:", err);
        updateDbStatus("Error Connecting", "error");
    }
}

// Update DB health status badge
function updateDbStatus(text, state) {
    const dot = document.querySelector(".status-dot");
    const textEl = document.getElementById("db-status-text");
    textEl.textContent = "Database: " + text;
    
    dot.className = "status-dot"; // reset
    if (state === "healthy") {
        dot.classList.add("healthy");
    } else if (state === "error") {
        dot.style.backgroundColor = "var(--color-danger)";
        dot.style.boxShadow = "0 0 10px var(--color-danger)";
    } else {
        dot.style.backgroundColor = "var(--color-warning)";
        dot.style.boxShadow = "0 0 10px var(--color-warning)";
    }
}

// Populate KPI elements
function populateKPIs(kpis) {
    document.getElementById("kpi-revenue").textContent = formatCurrency(kpis.total_revenue || 0);
    document.getElementById("kpi-orders").textContent = kpis.total_orders.toLocaleString();
    document.getElementById("kpi-customers").textContent = kpis.total_customers.toLocaleString();
    document.getElementById("kpi-alerts").textContent = kpis.low_stock_alerts.toLocaleString();
}

// Render Daily & Cumulative Revenue (Themed for Azure)
function renderRevenueTrendChart(dailyData) {
    const ctx = document.getElementById("chart-revenue-trend").getContext("2d");
    
    if (trendChart) trendChart.destroy();
    
    const labels = dailyData.map(d => d.date);
    const dailyRev = dailyData.map(d => d.daily_revenue);
    const cumulativeRev = dailyData.map(d => d.cumulative_revenue);
    
    trendChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Cumulative Sales',
                    data: cumulativeRev,
                    borderColor: '#0078d4', // Azure Blue
                    backgroundColor: 'rgba(0, 120, 212, 0.05)',
                    fill: true,
                    tension: 0.3,
                    yAxisID: 'y-cum',
                    borderWidth: 3
                },
                {
                    label: 'Daily Revenue',
                    data: dailyRev,
                    type: 'bar',
                    backgroundColor: 'rgba(92, 45, 145, 0.4)', // Microsoft Purple
                    borderColor: 'rgba(92, 45, 145, 0.8)',
                    yAxisID: 'y-daily',
                    barThickness: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    labels: { color: '#f3f4f6', font: { family: 'Outfit' } }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { color: '#9ca3af', font: { family: 'Outfit', size: 10 } }
                },
                'y-cum': {
                    position: 'left',
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { 
                        color: '#0078d4', 
                        font: { family: 'Outfit' },
                        callback: value => '$' + value.toLocaleString()
                    }
                },
                'y-daily': {
                    position: 'right',
                    grid: { display: false },
                    ticks: { 
                        color: '#5c2d91', 
                        font: { family: 'Outfit' },
                        callback: value => '$' + value.toLocaleString()
                    }
                }
            }
        }
    });
}

// Render Donut Chart for Categories (Themed for Azure)
function renderCategoryShareChart(categories) {
    const ctx = document.getElementById("chart-categories").getContext("2d");
    
    if (categoryChart) categoryChart.destroy();
    
    const labels = categories.map(c => c.category);
    const values = categories.map(c => c.market_share_percentage);
    
    categoryChart = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: values,
                backgroundColor: [
                    '#0078d4', // Azure Blue
                    '#5c2d91', // Microsoft Purple
                    '#107c41', // Microsoft Green
                    '#ffb900', // Microsoft Yellow
                    '#d83b01'  // Microsoft Orange/Red
                ],
                borderWidth: 1,
                borderColor: '#141c2f'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: '#f3f4f6', font: { family: 'Outfit', size: 11 } }
                },
                tooltip: {
                    callbacks: {
                        label: context => ` ${context.label}: ${context.raw}%`
                    }
                }
            },
            cutout: '65%'
        }
    });
}

// Populate Top Products Table
function populateTopProductsTable(products) {
    const tbody = document.querySelector("#table-products tbody");
    tbody.innerHTML = "";
    
    if (products.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center">No products found.</td></tr>`;
        return;
    }
    
    products.forEach(p => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td><strong>${escapeHTML(p.name)}</strong></td>
            <td><span class="badge">${escapeHTML(p.category)}</span></td>
            <td class="text-right">${p.total_units_sold.toLocaleString()}</td>
            <td class="text-right font-medium">${formatCurrency(p.total_revenue)}</td>
        `;
        tbody.appendChild(tr);
    });
}

// Populate Geography Table
function populateGeoSalesTable(geo) {
    const tbody = document.querySelector("#table-geo tbody");
    tbody.innerHTML = "";
    
    if (geo.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" class="text-center">No geographical data found.</td></tr>`;
        return;
    }
    
    geo.forEach(g => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td><strong>${escapeHTML(g.country)}</strong></td>
            <td class="text-right">${g.total_orders.toLocaleString()}</td>
            <td class="text-right font-medium">${formatCurrency(g.total_revenue)}</td>
        `;
        tbody.appendChild(tr);
    });
}

// Render Cohort Retention Heatmap
function renderCohortMatrix(cohorts) {
    const table = document.getElementById("table-cohort-retention");
    const thead = table.querySelector("thead");
    const tbody = table.querySelector("tbody");
    
    thead.innerHTML = "";
    tbody.innerHTML = "";
    
    if (!cohorts || cohorts.length === 0) {
        tbody.innerHTML = `<tr><td class="text-center">No cohort data retrieved. Make sure transactions span multiple months.</td></tr>`;
        return;
    }
    
    // Process records into structured maps
    const matrix = {};
    const cohortMonths = new Set();
    const orderMonths = new Set();
    const sizes = {};
    
    cohorts.forEach(c => {
        cohortMonths.add(c.cohort_month);
        orderMonths.add(c.order_month);
        
        if (!matrix[c.cohort_month]) {
            matrix[c.cohort_month] = {};
        }
        matrix[c.cohort_month][c.order_month] = c.retention_rate;
        sizes[c.cohort_month] = c.cohort_size;
    });
    
    const sortedCohorts = Array.from(cohortMonths).sort();
    const sortedOrders = Array.from(orderMonths).sort();
    
    // 1. Build Header
    const hr = document.createElement("tr");
    hr.innerHTML = `<th>Cohort</th><th>Size</th>`;
    
    const maxMonthsInterval = 6; // Cap display at Month 0 to Month 5
    for (let i = 0; i < maxMonthsInterval; i++) {
        const th = document.createElement("th");
        th.textContent = `Month ${i}`;
        hr.appendChild(th);
    }
    thead.appendChild(hr);
    
    // Helper to calculate months difference
    function getMonthDiff(m1, m2) {
        const [y1, month1] = m1.split('-').map(Number);
        const [y2, month2] = m2.split('-').map(Number);
        return (y2 - y1) * 12 + (month2 - month1);
    }
    
    // 2. Build rows
    sortedCohorts.forEach(cohort => {
        const tr = document.createElement("tr");
        
        const nameTd = document.createElement("td");
        nameTd.className = "cohort-header";
        nameTd.innerHTML = `<strong>${cohort}</strong>`;
        tr.appendChild(nameTd);
        
        const sizeTd = document.createElement("td");
        sizeTd.textContent = sizes[cohort];
        tr.appendChild(sizeTd);
        
        // Loop through interval index
        for (let idx = 0; idx < maxMonthsInterval; idx++) {
            const td = document.createElement("td");
            
            // Find active rate for this specific offset
            let rate = null;
            sortedOrders.forEach(orderMonth => {
                if (getMonthDiff(cohort, orderMonth) === idx) {
                    rate = matrix[cohort][orderMonth];
                }
            });
            
            if (rate !== null) {
                td.textContent = `${rate}%`;
                td.className = "cohort-cell " + getCohortColorClass(rate);
            } else {
                td.textContent = "-";
                td.style.color = "var(--text-muted)";
            }
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    });
}

function getCohortColorClass(rate) {
    if (rate >= 90) return "retention-100";
    if (rate >= 70) return "retention-80";
    if (rate >= 50) return "retention-60";
    if (rate >= 30) return "retention-40";
    if (rate >= 10) return "retention-20";
    return "retention-0";
}

// POST call to trigger database seeding ETL
async function triggerETLSeeding() {
    const loader = document.getElementById("seeding-loader");
    loader.classList.remove("hidden");
    
    try {
        const response = await fetch("/api/etl/seed", { method: "POST" });
        if (!response.ok) throw new Error("Seeding API failed");
        
        // Wait minor time for UX feeling
        await new Promise(resolve => setTimeout(resolve, 1500));
        
        await fetchAnalytics();
    } catch (err) {
        alert("ETL pipeline seeding failed: " + err.message);
    } finally {
        loader.classList.add("hidden");
    }
}

// Utilities
function formatCurrency(val) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val);
}

function escapeHTML(str) {
    return str.replace(/[&<>'"]/g, 
        tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
}
