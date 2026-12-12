# ---- ECR: the app's image repositories ----------------------------------------------------------
# Created here, not in workspace/infra: scripts/push-images.sh pushes the images before the app's
# plan/apply, so the repositories have to exist before the app's Terraform runs.
resource "aws_ecr_repository" "app" {
  for_each             = toset(["web", "api"])
  name                 = "${var.name_prefix}-${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.this.arn
  }
}

resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = aws_ecr_repository.app
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 30 most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 30
      }
      action = { type = "expire" }
    }]
  })
}
