# Project rules for every agent

Read `docs/SPEC.md` before changing anything. `PLAN.md` holds the current task list.

## Architecture (non-negotiable)
- Ingress only through the internal ALB. Never create internet-facing load balancers, public subnets, public IPs, internet gateways or public S3 access.
- The VPC, subnets, VPC endpoints, shared KMS key, ACM certificate, SNS topic and ECR repositories are inputs (`infra/variables.tf`, and `WEB_REPO_URL` / `API_REPO_URL` for `scripts/push-images.sh`). Never create them.
- AWS SDK calls must work over VPC endpoints: no hard-coded public endpoints.
- Models come from Bedrock only. No calls to other model providers from application code.
- Encrypt everything at rest with the KMS key passed in.

## Code
- npm workspaces: `apps/web`, `apps/api`, `apps/ingest`. TypeScript strict mode everywhere.
- Every workspace has `build`, `test` and `lint` scripts. Tests run offline: mock Bedrock, OpenSearch, S3 and DynamoDB.
- Config from environment variables populated from SSM/Secrets Manager at deploy time. No secrets in code, tests or Dockerfiles.
- Keep commits focused. Do not delete or weaken tests to make them pass.

## Terraform
- `infra/` is one root module. Pin provider versions. `terraform fmt` clean.
- Name resources with `var.name_prefix`. Tag everything with `app`, `env`, `backup=daily` where it applies.
- Output `alb_dns_name` (used by the loop's health check).

## Things you must not run
`terraform apply|destroy`, `aws ...`, `git push`. The orchestrator's deploy step handles deployment after human approval.

Do not write them into scripts either. No script in this repo may contain `terraform apply`, `terraform destroy`, `-auto-approve` or `-target`, or create AWS resources: the orchestrator runs scripts such as `push-images.sh` before the approval gate, so anything they create would skip human review. If a deploy step fails because a platform input is missing, report it; do not work around it.
