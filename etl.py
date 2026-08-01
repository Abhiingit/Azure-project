import random
from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from database import engine, Base, Customer, Product, Order, OrderItem, SessionLocal

# Mock Data Constants (themed for Microsoft Azure)
COUNTRIES = ["USA", "Canada", "United Kingdom", "Germany", "France", "Japan", "Australia", "India"]
CATEGORIES = {
    "Electronics": [
        ("Surface Book 4 Pro", 1499.99),
        ("Surface Buds 2", 199.99),
        ("Azure Developer Monitor 32", 399.99),
        ("YubiKey Azure Edition", 59.99),
        ("Microsoft Teams Room Hub", 249.99)
    ],
    "Apparel": [
        ("Azure Kubernetes Hoodie", 64.99),
        (".NET Core T-Shirt", 24.99),
        ("Azure Synapse Cap", 19.99),
        ("Cloud Advocate Windbreaker", 84.99),
        ("Azure Blue Cloud Socks", 14.99)
    ],
    "Home Decor": [
        ("Smart Desk Lamp", 89.99),
        ("Ergonomic Surface Chair", 320.00),
        ("Azure Cloud Shape Pillow", 29.99),
        ("Magnetic Cable Organizer", 15.99)
    ],
    "Fitness": [
        ("Activity Tracker Pro", 99.99),
        ("Microsoft Smart Water Bottle", 45.00),
        ("Yoga Mat (Azure Blue)", 34.99),
        ("Resistance Bands Set", 19.99)
    ],
    "Books": [
        ("Designing Distributed Systems", 40.00),
        ("Designing Data-Intensive Applications", 49.99),
        ("Azure Solutions Architect Guide", 44.99),
        ("SQL for Data Analysis", 34.99)
    ]
}

NAMES = ["Liam", "Olivia", "Noah", "Emma", "Oliver", "Ava", "Elijah", "Charlotte", "William", "Sophia",
         "James", "Amelia", "Benjamin", "Isabella", "Lucas", "Mia", "Henry", "Evelyn", "Alexander", "Harper",
         "Michael", "Camila", "Daniel", "Gianna", "Ethan", "Abigail", "Arthur", "Luna", "Sebastian", "Ella"]

SURNAMES = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez", "Martinez",
            "Hernandez", "Lopez", "Gonzalez", "Wilson", "Anderson", "Thomas", "Taylor", "Moore", "Jackson", "Martin"]

def recreate_tables():
    """Drops and recreates all tables to ensure a clean slate."""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    print("Database tables recreated successfully.")

def seed_data(db: Session, num_customers: int = 100, num_orders: int = 400):
    print(f"Starting database seeding with {num_customers} customers and {num_orders} orders...")
    
    # 1. Seed Products
    products = []
    for category, items in CATEGORIES.items():
        for name, price in items:
            product = Product(
                name=name,
                category=category,
                price=price,
                stock_quantity=random.randint(50, 200)
            )
            db.add(product)
            products.append(product)
    
    # 2. Seed Customers
    customers = []
    used_emails = set()
    for i in range(num_customers):
        name = f"{random.choice(NAMES)} {random.choice(SURNAMES)}"
        email = f"{name.lower().replace(' ', '.')}@example.com"
        # Avoid email collisions
        counter = 1
        while email in used_emails:
            email = f"{name.lower().replace(' ', '.')}{counter}@example.com"
            counter += 1
        used_emails.add(email)
        
        country = random.choice(COUNTRIES)
        # Random signup date within last 180 days
        signup_days_ago = random.randint(120, 180)
        created_at = datetime.utcnow() - timedelta(days=signup_days_ago)
        
        customer = Customer(
            name=name,
            email=email,
            country=country,
            created_at=created_at
        )
        db.add(customer)
        customers.append(customer)
        
    db.commit() # Commit so customer and product IDs are generated
    
    # 3. Seed Orders
    # Distribute orders over the last 120 days to capture time patterns
    start_date = datetime.utcnow() - timedelta(days=120)
    
    for _ in range(num_orders):
        customer = random.choice(customers)
        # Order date is after customer creation date
        min_date = max(start_date, customer.created_at)
        days_range = (datetime.utcnow() - min_date).days
        if days_range <= 0:
            order_date = datetime.utcnow()
        else:
            order_date = min_date + timedelta(days=random.randint(0, days_range))
            # randomize hour/minute
            order_date = order_date.replace(hour=random.randint(8, 20), minute=random.randint(0, 59))
            
        status = random.choices(["Completed", "Pending", "Cancelled"], weights=[0.85, 0.10, 0.05], k=1)[0]
        
        order = Order(
            customer_id=customer.id,
            order_date=order_date,
            status=status
        )
        db.add(order)
        
        # Add 1 to 4 items to the order
        num_items = random.randint(1, 4)
        selected_products = random.sample(products, num_items)
        for product in selected_products:
            qty = random.choices([1, 2, 3], weights=[0.7, 0.2, 0.1], k=1)[0]
            
            order_item = OrderItem(
                order=order,
                product_id=product.id,
                quantity=qty,
                unit_price=product.price
            )
            db.add(order_item)
            
            # Update product stock
            if status != "Cancelled":
                product.stock_quantity = max(0, product.stock_quantity - qty)
                
    db.commit()
    print("Database seeding completed successfully!")

if __name__ == "__main__":
    db = SessionLocal()
    try:
        recreate_tables()
        seed_data(db)
    finally:
        db.close()
