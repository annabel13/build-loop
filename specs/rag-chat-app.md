# Spec: Private RAG Chat + Document Agents (test app)

## Goal
A test application, deployed privately on AWS, with a React front end offering:
1. **Chat with documents (RAG).** Users upload PDF, DOCX, TXT or MD files, then ask questions.
   Answers stream back and cite the source document and chunk.
2. **Document agents.** A user gives a topic or brief. A researcher → analyzer → writer agent team
   produces a new document (Markdown, exportable to DOCX), using the uploaded corpus as its sources.
   Progress for each agent step shows live in the UI.

## Target architecture (fixed — do not change the network design)
Traffic enters only through an **internal Application Load Balancer** (no internet-facing endpoints).

**Private subnet 1 — application**
- App security group A: **ECS Fargate**, **API Gateway (private REST API)**, **Lambda**, **Amazon Bedrock** (VPC interface endpoint)
- App security group B: **Amazon OpenSearch Service** (vector store), **Amazon S3** (gateway endpoint), **Amazon DynamoDB** (gateway endpoint)

**Private subnet 2 — shared services**
- CloudWatch, Secrets Manager, Systems Manager (Parameter Store), KMS, AWS Backup, SNS, EventBridge, IAM, ACM
- These already exist or are owned by the platform team. The app **consumes** them by ID/ARN through Terraform variables or remote state. It does not create VPCs, subnets, endpoints, shared KMS keys or ECR repositories.
- The platform team also owns the **ECR repositories** for the `web` and `api` images. Their URLs arrive as Terraform variables `web_repository_url` and `api_repository_url`, and as `WEB_REPO_URL` / `API_REPO_URL` in the environment of `scripts/push-images.sh`.

## Components to build
| Path | What |
| --- | --- |
| `apps/web` | React + Vite + TypeScript. Chat page, Documents page (upload, list, delete), Agents page (start a job, watch steps, download result). Served by nginx in a Fargate task. |
| `apps/api` | Node 22 + TypeScript (Fastify). `/api/health`, `/api/chat` (SSE streaming), `/api/docs`, `/api/jobs`. Hosts the agent team with LangGraph.js. Fargate service behind the ALB at `/api/*`. |
| `apps/ingest` | Lambda (TypeScript). Triggered by S3 `ObjectCreated` on the uploads prefix: extract text, chunk (~800 tokens, 100 overlap), embed with Bedrock Titan Text Embeddings v2, upsert into OpenSearch k-NN index. Writes status to DynamoDB. |
| `infra/` | Terraform ≥ 1.6, AWS provider `~> 6.0` (not 5.x: deploys authenticate with `aws login` sessions, which the 5.x provider cannot read). One root module for the app: ECS cluster/services/task defs, ALB listener rules + target groups, Lambda, private API Gateway, OpenSearch domain (VPC, encrypted), S3 buckets, DynamoDB tables, IAM task/function roles, CloudWatch log groups and alarms → SNS. Outputs `alb_dns_name`. No ECR repositories: task definitions use `var.web_repository_url` / `var.api_repository_url`, and the task execution role's ECR pull permission is scoped to those two repositories (look them up with `data "aws_ecr_repository"` by name if ARNs are needed). |
| `scripts/push-images.sh` | Builds and pushes `web` and `api` images to the existing repositories in `WEB_REPO_URL` / `API_REPO_URL`, tags with the git SHA, writes the tags to `infra/image.auto.tfvars`. If either variable is missing it exits non-zero with a clear message. It never runs `terraform apply`, never creates AWS resources, and never reads repository URLs from Terraform state. |

## Data
- **S3**: `uploads/` (source documents), `generated/` (agent outputs). SSE-KMS with the shared key; block all public access; versioning on.
- **DynamoDB**: `sessions` (chat history, TTL 30 days), `documents` (ingest status), `jobs` (agent job state and step log). PITR on; KMS encryption.
- **OpenSearch**: index `chunks` with `knn_vector` (dimension from the embedding model), `docId`, `chunkIdx`, `text`, `title`.

## Models (Bedrock only — no traffic leaves the VPC)
- Chat and agents: an Anthropic Claude model on Bedrock, model ID from SSM parameter `/app/bedrock/chat-model-id`.
- Embeddings: `amazon.titan-embed-text-v2:0`, model ID from SSM `/app/bedrock/embed-model-id`.

## Agent team (in `apps/api`, LangGraph.js)
- **Researcher**: plans queries, retrieves top-k chunks from OpenSearch, collects notes with citations.
- **Analyzer**: groups findings, flags gaps and contradictions, proposes an outline.
- **Writer**: drafts the document from the outline and notes; every claim cites a source chunk.
- A job runs asynchronously; each step's output is stored in `jobs` and streamed to the UI over SSE. Max 3 researcher→analyzer loops when the analyzer reports gaps.

## Security and operations
- No public IPs, no NAT dependency for app traffic; all AWS service calls go through VPC endpoints.
- No secrets in code or images. Config from SSM; secrets from Secrets Manager.
- ALB HTTPS listener with an ACM certificate (ARN passed in as a variable).
- Least-privilege IAM per service. Structured JSON logs to CloudWatch. Alarms on 5xx rate and Lambda errors → SNS topic (ARN passed in).
- AWS Backup plan tag on DynamoDB tables and S3 buckets (`backup=daily`).

## Acceptance criteria
- `npm test` passes in every workspace; the API has unit tests for retrieval, chat and the agent graph with Bedrock and OpenSearch mocked.
- `terraform validate` and `terraform plan` succeed with the provided variables.
- `GET /api/health` through the ALB returns 200 with `{ status: "ok" }` and checks Bedrock, OpenSearch and DynamoDB reachability.
- Uploading a document makes it searchable within 2 minutes; chat answers cite it.
- An agent job produces a cited Markdown document and shows each step in the UI.
- No resource in `infra/` is internet-facing.
