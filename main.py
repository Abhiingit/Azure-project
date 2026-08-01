from fastapi import FastAPI, Depends, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
import os

from database import get_db, engine, Base
import queries
import etl

app = FastAPI(title="Azure PostgreSQL Sales Analytics Platform")

# Ensure static directory exists
os.makedirs("static", exist_ok=True)

# Mount static files (will hold our frontend dashboard)
app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get("/")
def read_root():
    """Serves the index.html file directly at the root URL."""
    index_path = os.path.join("static", "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"message": "Azure Database for PostgreSQL Sales Analytics API is running. Dashboard file not found."}

@app.get("/api/health")
def health_check():
    """Returns database connectivity and backend system status."""
    try:
        # Check connection
        db_type = queries.get_dialect()
        return {"status": "healthy", "database_type": db_type}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Database connection error: {str(e)}")

@app.post("/api/etl/seed")
def seed_database(db: Session = Depends(get_db)):
    """Triggers the ETL pipeline to drop, recreate, and seed tables with mock transactions."""
    try:
        etl.recreate_tables()
        etl.seed_data(db, num_customers=100, num_orders=400)
        return {"status": "success", "message": "Database successfully seeded with Microsoft-themed analytical mock data."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"ETL Seeding failed: {str(e)}")

@app.get("/api/analytics")
def get_dashboard_data(db: Session = Depends(get_db)):
    """Executes advanced analytical SQL queries to fetch dashboard statistics."""
    try:
        # Check if tables exist, if not, create and seed them automatically so the demo is ready out-of-the-box
        inspector = engine.dialect.inspector(engine) if hasattr(engine.dialect, "inspector") else None
        if inspector:
            tables = inspector.get_table_names()
        else:
            # Fallback for older SQLAlchemy
            from sqlalchemy import inspect
            tables = inspect(engine).get_table_names()
            
        if "customers" not in tables or "orders" not in tables:
            print("Database not initialized. Seeding tables...")
            etl.recreate_tables()
            etl.seed_data(db, num_customers=100, num_orders=400)

        # Retrieve SQL statistics
        kpis = queries.get_kpis(db)
        daily_revenue = queries.get_daily_revenue(db)
        categories = queries.get_category_performance(db)
        top_products = queries.get_top_products(db, limit=5)
        geo_sales = queries.get_geography_sales(db)
        cohorts = queries.get_cohort_retention(db)

        return {
            "kpis": kpis,
            "daily_revenue": daily_revenue,
            "categories": categories,
            "top_products": top_products,
            "geo_sales": geo_sales,
            "cohorts": cohorts
        }
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed to fetch analytical metrics: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
