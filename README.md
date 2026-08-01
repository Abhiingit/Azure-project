# Azure Database for PostgreSQL Sales Analytics Platform

A professional, production-grade demonstration platform showcasing real-time sales aggregation, ETL data pipelines, and advanced SQL analytical queries on Microsoft Azure. The platform features an interactive premium dark mode dashboard using glassmorphism styling, backend API services powered by FastAPI, and Infrastructure as Code (IaC) managed by Terraform.

---

## System Architecture

The following diagram illustrates the deployment topology on Microsoft Azure:

```mermaid
graph TD
    User([Browser / Client]) -->|HTTPS| ContainerApp[Azure Container App <br> FastAPI Web Service]
    
    subgraph Azure [Microsoft Azure]
        subgraph VNet [Azure Virtual Network]
            ContainerApp -->|VNet Integration| DelegatedSubnet[Delegated ACA Subnet]
            DelegatedSubnet -->|Private Virtual Network Link| PostgresSQL[(Azure Database for PostgreSQL <br> Flexible Server)]
        end
        
        KeyVault[Azure Key Vault] -.->|Injects DATABASE_URL <br> at Container Boot| ContainerApp
    end
    
    style User fill:#05070c,stroke:#0078d4,stroke-width:2px,color:#fff
    style ContainerApp fill:#1e293b,stroke:#00BCF2,stroke-width:2px,color:#fff
    style PostgresSQL fill:#1e293b,stroke:#107C41,stroke-width:2px,color:#fff
    style KeyVault fill:#1e293b,stroke:#F2C811,stroke-width:1px,color:#fff
    style VNet fill:#0f172a,stroke:#64748b,stroke-width:1px,color:#94a3b8
```

### Architectural Key Pillars
1. **Serverless Scalability**: The Python API & dashboard are deployed on **Azure Container Apps**, autoscaling down to zero when idle to control costs and up horizontally to meet load demands.
2. **Private Networking (Zero Public IP)**: Azure Database for PostgreSQL Flexible Server is configured with Private Access. The database has no public IP. Traffic travels through VNet subnets and private virtual network links, remaining completely isolated from the public internet.
3. **Identity-based Secret Storage**: Sensitive database credentials (connection URL containing server, database name, master username, and passwords) are stored securely in **Azure Key Vault** and retrieved at runtime using User-Assigned Managed Identity, avoiding hardcoded passwords.
4. **Declarative Environments**: The infrastructure stack is fully automated via **Terraform** configurations using the `azurerm` provider.

---

## Database Schema & Relationship

The data model depicts transactional sales operations. It contains four core tables designed for high-performance indexing:

```mermaid
erDiagram
    customers {
        int id PK
        string name
        string email UK
        string country
        datetime created_at
    }
    products {
        int id PK
        string name
        string category
        float price
        int stock_quantity
    }
    orders {
        int id PK
        int customer_id FK
        datetime order_date
        string status
    }
    order_items {
        int id PK
        int order_id FK
        int product_id FK
        int quantity
        float unit_price
    }
    
    customers ||--o{ orders : "places"
    products ||--o{ order_items : "contained_in"
    orders ||--|{ order_items : "consists_of"
```

---

## Advanced SQL Analytical Engine

The core value proposition of the platform is execution of advanced relational queries in `queries.py` to yield sales intelligence:

### 1. Cumulative Revenue Trend (Window Functions)
Computes daily revenue alongside running cumulative sales using aggregate window functions:
```sql
SELECT 
    order_date::date as date,
    ROUND(SUM(oi.quantity * oi.unit_price), 2) as daily_revenue,
    ROUND(SUM(SUM(oi.quantity * oi.unit_price)) OVER (
        ORDER BY order_date::date
    ), 2) as cumulative_revenue
FROM orders o
JOIN order_items oi ON o.id = oi.order_id
WHERE o.status = 'Completed'
GROUP BY order_date::date
ORDER BY date;
```

### 2. Category Performance (Common Table Expressions - CTEs)
Determines market share percentage and sales volume for each product category using multiple CTEs:
```sql
WITH CategorySales AS (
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
ORDER BY category_revenue DESC;
```

### 3. Customer Cohort Retention Rate Matrix
Measures cohort longevity by placing customers into monthly acquisition cohorts based on registration date, tracking transaction activity in consecutive intervals:
```sql
WITH Cohorts AS (
    SELECT 
        id as customer_id,
        to_char(created_at, 'YYYY-MM') as cohort_month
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
ORDER BY r.cohort_month, r.order_month;
```

---

## Local Setup & Development

This codebase supports automatic fallback to a local **SQLite** database, making local runs extremely fast without needing Azure permissions.

### Prerequisites
- Python 3.8+ installed on your system.

### Steps
1. **Clone the Repository** and navigate into the workspace:
   ```bash
   cd MIcrosoft
   ```

2. **Create and Activate a Virtual Environment**:
   ```bash
   # Windows Powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   
   # Linux/macOS
   python3 -m venv venv
   source venv/bin/activate
   ```

3. **Install Dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

4. **Seed the Local Database**:
   Run the ETL process locally to generate 180 days of mock sales, customers, and order history:
   ```bash
   python etl.py
   ```
   *Note: This creates a local SQLite database named `sales_analytics.db` in the root folder.*

5. **Start the API Server**:
   ```bash
   python main.py
   ```

6. **Access the Dashboard**:
   Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

---

## Azure Production Deployment

Production infrastructure can be automatically provisioned using the Terraform scripts.

### 1. Provision Infrastructure with Terraform
Navigate to the `/terraform` directory:
```bash
cd terraform
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```
*Variables such as `db_admin_password` can be passed via environment variables or interactive prompt.*

### 2. Container Build and Deploy
Build the docker container and push it to Azure Container Registry (ACR):
```bash
# Authenticate Azure CLI
az login

# Build image using ACR Build
az acr build --registry <acr_name> --image sales-analytics/api:latest .
```
Configure your Azure Container App to point to the newly uploaded registry path and grant its user-assigned managed identity permissions to pull from ACR.
