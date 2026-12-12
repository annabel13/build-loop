data "aws_caller_identity" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
}

# ---- KMS: one customer-managed key for everything the app encrypts -------------------------------
data "aws_iam_policy_document" "kms" {
  statement {
    sid       = "AccountAdmin"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${local.account}:root"]
    }
  }

  statement {
    sid       = "CloudWatchLogs"
    actions   = ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["logs.${var.region}.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:aws:logs:${var.region}:${local.account}:*"]
    }
  }

  # CloudWatch alarms publishing to the encrypted SNS topic.
  statement {
    sid       = "CloudWatchAlarms"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
  }
}

resource "aws_kms_key" "this" {
  description         = "${var.name_prefix} shared encryption key"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.kms.json

  # Deleting this key makes everything the app stored unreadable.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "this" {
  name          = "alias/${var.name_prefix}"
  target_key_id = aws_kms_key.this.key_id
}

# ---- SNS: alarms and ingest-failure notifications ------------------------------------------------
resource "aws_sns_topic" "alarms" {
  name              = "${var.name_prefix}-alarms"
  kms_master_key_id = aws_kms_key.this.arn
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# ---- ALB certificate: self-signed, covers the internal ALB's AWS hostname ------------------------
resource "tls_private_key" "alb" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_self_signed_cert" "alb" {
  private_key_pem = tls_private_key.alb.private_key_pem

  subject {
    common_name = "${var.name_prefix}.internal"
  }

  # The ALB's name is internal-<name>-<id>.<region>.elb.amazonaws.com: one label under the wildcard.
  dns_names             = ["${var.name_prefix}.internal", "*.${var.region}.elb.amazonaws.com"]
  validity_period_hours = 8760 # 1 year
  early_renewal_hours   = 720  # an apply in the last 30 days re-issues it
  is_ca_certificate     = true # lets NODE_EXTRA_CA_CERTS trust it directly
  allowed_uses          = ["digital_signature", "key_encipherment", "server_auth", "cert_signing"]
}

# Re-importing a renewed certificate keeps the same ARN, so the app's listener needs no change.
resource "aws_acm_certificate" "alb" {
  private_key      = tls_private_key.alb.private_key_pem
  certificate_body = tls_self_signed_cert.alb.cert_pem
  tags             = { Name = "${var.name_prefix}-alb" }
}

# ---- Bedrock model IDs the app reads from SSM (paths are the app's variable defaults) ------------
resource "aws_ssm_parameter" "chat_model_id" {
  name  = "/app/bedrock/chat-model-id"
  type  = "String"
  value = var.chat_model_id
}

resource "aws_ssm_parameter" "embed_model_id" {
  name  = "/app/bedrock/embed-model-id"
  type  = "String"
  value = var.embed_model_id
}
