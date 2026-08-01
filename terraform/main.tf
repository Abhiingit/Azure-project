# Terraform configuration for Azure Database for PostgreSQL & Container Apps Infrastructure

terraform {
  required_version = ">= 1.3.0"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 3.0"
    }
  }
}

provider "azurerm" {
  features {}
}

# ==========================================
# VARIABLES
# ==========================================
variable "resource_group_name" {
  type        = string
  description = "The name of the Azure Resource Group"
  default     = "rg-sales-analytics-prod"
}

variable "location" {
  type        = string
  description = "The Azure region to deploy resources"
  default     = "East US"
}

variable "db_admin_user" {
  type        = string
  description = "Administrator username for PostgreSQL Flexible Server"
  default     = "azureuser"
}

variable "db_admin_password" {
  type        = string
  description = "Administrator password for PostgreSQL Flexible Server"
  sensitive   = true
}

# ==========================================
# RESOURCE GROUP
# ==========================================
resource "azurerm_resource_group" "rg" {
  name     = var.resource_group_name
  location = var.location
}

# ==========================================
# NETWORKING (VNet & Subnets)
# ==========================================

# 1. Virtual Network
resource "azurerm_virtual_network" "vnet" {
  name                = "vnet-analytics"
  address_space       = ["10.0.0.0/16"]
  location            = azurerm_resource_group.rg.location
  resource_group_name = azurerm_resource_group.rg.name
}

# 2. Delegated Subnet for Azure Database for PostgreSQL Flexible Server
resource "azurerm_subnet" "db_subnet" {
  name                 = "subnet-postgresql"
  resource_group_name  = azurerm_resource_group.rg.name
  virtual_network_name = azurerm_virtual_network.vnet.name
  address_prefixes     = ["10.0.1.0/24"]
  
  delegation {
    name = "postgresql-delegation"
    service_delegation {
      name    = "Microsoft.DBforPostgreSQL/flexibleServers"
      actions = ["Microsoft.Network/virtualNetworks/subnets/action"]
    }
  }
}

# 3. Delegated Subnet for Azure Container Apps Environment
resource "azurerm_subnet" "aca_subnet" {
  name                 = "subnet-containerapps"
  resource_group_name  = azurerm_resource_group.rg.name
  virtual_network_name = azurerm_virtual_network.vnet.name
  address_prefixes     = ["10.0.2.0/24"]
}

# 4. Private DNS Zone for PostgreSQL Flexible Server VNet Integration
resource "azurerm_private_dns_zone" "postgres_dns" {
  name                = "sales-analytics-postgres.private.postgres.database.azure.com"
  resource_group_name = azurerm_resource_group.rg.name
}

# 5. Link Private DNS Zone to the VNet
resource "azurerm_private_dns_zone_virtual_network_link" "dns_vnet_link" {
  name                  = "link-dns-vnet"
  resource_group_name   = azurerm_resource_group.rg.name
  private_dns_zone_name = azurerm_private_dns_zone.postgres_dns.name
  virtual_network_id    = azurerm_virtual_network.vnet.id
}

# ==========================================
# DATABASE (Azure Database for PostgreSQL Flexible Server)
# ==========================================

resource "azurerm_postgresql_flexible_server" "postgres" {
  name                   = "postgres-sales-analytics-srv"
  resource_group_name    = azurerm_resource_group.rg.name
  location               = azurerm_resource_group.rg.location
  version                = "15"
  delegated_subnet_id    = azurerm_subnet.db_subnet.id
  private_dns_zone_id    = azurerm_private_dns_zone.postgres_dns.id
  administrator_login    = var.db_admin_user
  administrator_password = var.db_admin_password
  
  sku_name   = "B_Standard_B1ms" # Burstable tier, cost-effective for dev/demo
  storage_mb = 32768             # 32 GB minimum
  
  depends_on = [azurerm_private_dns_zone_virtual_network_link.dns_vnet_link]
}

resource "azurerm_postgresql_flexible_server_database" "db" {
  name      = "sales_analytics"
  server_id = azurerm_postgresql_flexible_server.postgres.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

# ==========================================
# KEY VAULT & SECRETS
# ==========================================

# 1. Azure Key Vault
resource "azurerm_key_vault" "vault" {
  name                        = "kv-sales-analytics-demo"
  location                    = azurerm_resource_group.rg.location
  resource_group_name         = azurerm_resource_group.rg.name
  enabled_for_disk_encryption = true
  tenant_id                   = data.azurerm_client_config.current.tenant_id
  soft_delete_retention_days  = 7
  purge_protection_enabled    = false

  sku_name = "standard"
}

data "azurerm_client_config" "current" {}

# Key Vault Access Policy for Terraform Deployer (to write secrets)
resource "azurerm_key_vault_access_policy" "deployer_policy" {
  key_vault_id = azurerm_key_vault.vault.id
  tenant_id    = data.azurerm_client_config.current.tenant_id
  object_id    = data.azurerm_client_config.current.object_id

  secret_permissions = [
    "Get", "List", "Set", "Delete", "Purge", "Recover"
  ]
}

# Store PostgreSQL Connection URL inside Key Vault
resource "azurerm_key_vault_secret" "database_url_secret" {
  name         = "database-url"
  value        = "postgresql+psycopg2://${var.db_admin_user}:${var.db_admin_password}@${azurerm_postgresql_flexible_server.postgres.fqdn}/${azurerm_postgresql_flexible_server_database.db.name}"
  key_vault_id = azurerm_key_vault.vault.id
  
  depends_on = [azurerm_key_vault_access_policy.deployer_policy]
}

# ==========================================
# MANAGED IDENTITY & ACCESS CONTROL
# ==========================================

# 1. User Assigned Identity for Container App
resource "azurerm_user_assigned_identity" "aca_identity" {
  name                = "id-sales-analytics-runner"
  location            = azurerm_resource_group.rg.location
  resource_group_name = azurerm_resource_group.rg.name
}

# 2. Key Vault Access Policy for Container App Identity (Read Only)
resource "azurerm_key_vault_access_policy" "aca_keyvault_policy" {
  key_vault_id = azurerm_key_vault.vault.id
  tenant_id    = data.azurerm_client_config.current.tenant_id
  object_id    = azurerm_user_assigned_identity.aca_identity.principal_id

  secret_permissions = [
    "Get", "List"
  ]
}

# ==========================================
# CONTAINER APP (FastAPI App Deployment)
# ==========================================

# 1. Container App Environment
resource "azurerm_container_app_environment" "aca_env" {
  name                           = "env-sales-analytics"
  location                       = azurerm_resource_group.rg.location
  resource_group_name            = azurerm_resource_group.rg.name
  infrastructure_subnet_id       = azurerm_subnet.aca_subnet.id
  internal_load_balancer_enabled = false
}

# 2. Container App
resource "azurerm_container_app" "analytics_api" {
  name                         = "ca-sales-analytics-api"
  container_app_environment_id = azurerm_container_app_environment.aca_env.id
  resource_group_name          = azurerm_resource_group.rg.name
  revision_mode                = "Single"

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.aca_identity.id]
  }

  ingress {
    external_enabled = true
    target_port      = 8000
    traffic_weight {
      percentage      = 100
      latest_revision = true
    }
  }

  template {
    container {
      name   = "api"
      image  = "mcr.microsoft.com/azuredocs/aci-helloworld:latest" # Placeholder, replace with your actual docker registry path after build
      cpu    = "0.5"
      memory = "1.0Gi"

      env {
        name  = "KEY_VAULT_NAME"
        value = azurerm_key_vault.vault.name
      }
    }
  }
  
  depends_on = [azurerm_key_vault_access_policy.aca_keyvault_policy]
}

# ==========================================
# OUTPUTS
# ==========================================
output "container_app_url" {
  value       = "https://${azurerm_container_app.analytics_api.ingress[0].fqdn}"
  description = "The public endpoint URL of the sales analytics API"
}
