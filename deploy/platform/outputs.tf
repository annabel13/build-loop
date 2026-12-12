# write-env.ps1 copies each entry of `env` into .env. List values are JSON, which Terraform
# accepts for list-typed TF_VAR_ variables.
output "env" {
  value = {
    TF_VAR_aws_region          = var.region
    TF_VAR_name_prefix         = var.name_prefix
    TF_VAR_env                 = var.environment
    TF_VAR_vpc_id              = var.vpc_id
    TF_VAR_app_subnet_ids      = jsonencode(aws_subnet.app[*].id)
    TF_VAR_shared_subnet_ids   = jsonencode(aws_subnet.shared[*].id)
    TF_VAR_kms_key_arn         = aws_kms_key.this.arn
    TF_VAR_sns_topic_arn       = aws_sns_topic.alarms.arn
    TF_VAR_acm_certificate_arn = aws_acm_certificate.alb.arn
    TF_VAR_execute_api_vpce_id = try(aws_vpc_endpoint.interface["execute-api"].id, "")
  }
}

output "alb_certificate_pem" {
  description = "Public certificate; write-env.ps1 saves it for NODE_EXTRA_CA_CERTS."
  value       = tls_self_signed_cert.alb.cert_pem
}
