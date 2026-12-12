# Platform stack: the shared resources the app's Terraform (workspace/infra) consumes but never
# creates — private subnets, VPC endpoints, KMS key, SNS topic, ALB certificate, ECR repositories,
# Bedrock model parameters. Apply it by hand once, then run write-env.ps1 to copy its outputs into .env.
#
# State is local (deploy/platform/terraform.tfstate, git-ignored). It holds the certificate's
# private key, so keep it off shared drives.

terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
    tls = {
      source  = "hashicorp/tls"
      version = ">= 4.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = var.name_prefix
      ManagedBy = "build-loop/deploy/platform"
    }
  }
}
