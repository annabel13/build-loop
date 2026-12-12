variable "region" {
  type    = string
  default = "us-east-1"
}

variable "vpc_id" {
  description = "Existing VPC to add the private subnets and endpoints to."
  type        = string
  default     = "vpc-08587e842ab396996"
}

variable "name_prefix" {
  type    = string
  default = "ragchat"
}

variable "environment" {
  description = "Passed to the app as TF_VAR_env."
  type        = string
  default     = "test"
}

variable "azs" {
  description = "Two availability zones for the private subnets."
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

# The default VPC's public subnets use 172.31.0.0 - 172.31.95.255; these sit above them.
variable "app_subnet_cidrs" {
  type    = list(string)
  default = ["172.31.96.0/20", "172.31.112.0/20"]
}

variable "shared_subnet_cidrs" {
  description = "Shared-services subnets that hold the interface VPC endpoints."
  type        = list(string)
  default     = ["172.31.128.0/24", "172.31.129.0/24"]
}

variable "enable_endpoints" {
  description = "Interface endpoints cost ~$8/month each per AZ. Set false to remove them while the app is not deployed."
  type        = bool
  default     = true
}

variable "alarm_email" {
  description = "Email subscribed to the alarm topic. Empty = no subscription."
  type        = string
  default     = ""
}

variable "chat_model_id" {
  description = "Bedrock Claude model or inference profile ID, stored in SSM for the app."
  type        = string
  default     = "us.anthropic.claude-sonnet-5-5"
}

variable "embed_model_id" {
  type    = string
  default = "amazon.titan-embed-text-v2:0"
}
