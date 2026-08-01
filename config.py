import os
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    PROJECT_NAME: str = "Azure SQL Database Sales Analytics Platform"
    
    # Database configuration parameters (fallbacks for local PostgreSQL)
    DB_USER: str = os.getenv("DB_USER", "postgres")
    DB_PASS: str = os.getenv("DB_PASS", "")
    DB_NAME: str = os.getenv("DB_NAME", "sales_analytics")
    DB_HOST: str = os.getenv("DB_HOST", "127.0.0.1")
    DB_PORT: str = os.getenv("DB_PORT", "5432")
    
    # Azure Key Vault configuration (for production)
    KEY_VAULT_NAME: str = os.getenv("KEY_VAULT_NAME", "")
    
    @property
    def DATABASE_URL(self) -> str:
        # If KEY_VAULT_NAME is provided, fetch DATABASE_URL from Azure Key Vault
        if self.KEY_VAULT_NAME:
            try:
                from azure.identity import DefaultAzureCredential
                from azure.keyvault.secrets import SecretClient
                vault_url = f"https://{self.KEY_VAULT_NAME}.vault.azure.net"
                credential = DefaultAzureCredential()
                client = SecretClient(vault_url=vault_url, credential=credential)
                # Key Vault secret names cannot contain underscores, usually they use dashes e.g. "database-url"
                secret = client.get_secret("database-url")
                return secret.value
            except Exception as e:
                print(f"Error fetching secret from Azure Key Vault: {str(e)}")
                # Fallback to env var if Key Vault fails
                if os.getenv("DATABASE_URL"):
                    return os.getenv("DATABASE_URL")
        
        # Fallback to local SQLite if specified, otherwise local PostgreSQL
        use_sqlite = os.getenv("USE_SQLITE", "true").lower() == "true"
        if use_sqlite:
            return f"sqlite:///./{self.DB_NAME}.db"
        
        # Standard TCP connection for local/external PostgreSQL
        return f"postgresql+psycopg2://{self.DB_USER}:{self.DB_PASS}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"

settings = Settings()
