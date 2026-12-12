data "aws_vpc" "this" {
  id = var.vpc_id
}

# ---- Private subnets: own route table with no internet route ------------------------------------
resource "aws_route_table" "private" {
  vpc_id = var.vpc_id
  tags   = { Name = "${var.name_prefix}-private" }
}

resource "aws_subnet" "app" {
  count                   = length(var.app_subnet_cidrs)
  vpc_id                  = var.vpc_id
  cidr_block              = var.app_subnet_cidrs[count.index]
  availability_zone       = var.azs[count.index]
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.name_prefix}-app-${var.azs[count.index]}" }
}

resource "aws_subnet" "shared" {
  count                   = length(var.shared_subnet_cidrs)
  vpc_id                  = var.vpc_id
  cidr_block              = var.shared_subnet_cidrs[count.index]
  availability_zone       = var.azs[count.index]
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.name_prefix}-shared-${var.azs[count.index]}" }
}

resource "aws_route_table_association" "app" {
  count          = length(aws_subnet.app)
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.private.id
}

resource "aws_route_table_association" "shared" {
  count          = length(aws_subnet.shared)
  subnet_id      = aws_subnet.shared[count.index].id
  route_table_id = aws_route_table.private.id
}

# ---- VPC endpoints: the app has no NAT, so every AWS call goes through one -----------------------
locals {
  interface_services = var.enable_endpoints ? toset([
    "execute-api", "ecr.api", "ecr.dkr", "logs", "bedrock-runtime", "ssm", "kms",
  ]) : toset([])
}

resource "aws_security_group" "endpoints" {
  name        = "${var.name_prefix}-endpoints"
  description = "Interface VPC endpoints: HTTPS from the VPC"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name_prefix}-endpoints" }
}

resource "aws_vpc_security_group_ingress_rule" "endpoints_https" {
  security_group_id = aws_security_group.endpoints.id
  description       = "HTTPS from the VPC"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = data.aws_vpc.this.cidr_block
}

resource "aws_vpc_endpoint" "interface" {
  for_each            = local.interface_services
  vpc_id              = var.vpc_id
  service_name        = "com.amazonaws.${var.region}.${each.key}"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = aws_subnet.shared[*].id
  security_group_ids  = [aws_security_group.endpoints.id]
  private_dns_enabled = true
  tags                = { Name = "${var.name_prefix}-${each.key}" }
}

# Gateway endpoints are free; S3 is also where ECR stores image layers.
resource "aws_vpc_endpoint" "gateway" {
  for_each          = toset(["s3", "dynamodb"])
  vpc_id            = var.vpc_id
  service_name      = "com.amazonaws.${var.region}.${each.key}"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.private.id]
  tags              = { Name = "${var.name_prefix}-${each.key}" }
}
