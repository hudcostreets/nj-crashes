"""nj-crashes AWS Batch + Fargate infra (see specs/done/reproc-infra-iac.md).

Owns the `nj-crashes-*` namespace declaratively so `dvx.batch.submit(
prefix=<jobdef>, queue='nj-crashes')` can run reproc jobs against it with
NO `bootstrap` call. Resource names mirror `dvx.batch`'s prefix derivation, so
submit finds them.

Stacks: `hccs` (HCCS AWS; data via R2, creds injected from Secrets Manager) and
`dev` (legacy RAC AWS; data via the task role's S3 grants), being retired per
specs/done/rac-to-hccs.md.
"""
import json

import pulumi
import pulumi_aws as aws

cfg = pulumi.Config()
REGION = aws.config.region or "us-east-1"
PREFIX = "nj-crashes"
VCPU = cfg.get("vcpu") or "16"
MEMORY_MIB = cfg.get("memory_mib") or "65536"
# S3 bucket the task role may read/write (legacy RAC stack only; HCCS moves data
# via R2 keys from `secrets`, so its task role gets no S3 grants).
S3_BUCKET = cfg.get("s3_bucket")
# Adopt a pre-existing ECR repo instead of creating it (legacy RAC stack).
IMPORT_ECR = cfg.get_bool("import_ecr") or False
# Plain env for every job def (e.g. `NJC_S3`, `AWS_ENDPOINT_URL_S3`).
ENV: dict[str, str] = cfg.get_object("env") or {}
# Env var → Secrets Manager secret, injected into job defs with `secrets: true`.
# Each is `{arn: …}` (existing secret) or `{name: …}` (Pulumi creates the empty
# secret; its value is set out of band, so it never enters Pulumi state).
SECRETS: dict[str, dict] = cfg.get_object("secrets") or {}
# One Batch job definition per entry, keyed by name (= the `prefix` that
# `batch/submit -d` passes to `dvx.batch.submit`). Each has an `arch` and
# either a `ref` (git SHA on GitHub, whose image `.github/workflows/batch-image.yml`
# built and pushed to ECR as `<ref[:11]>-<arch>`; looked up here, never built
# locally) or a prebuilt `image` URI; `secrets: true` injects `SECRETS`. All
# share the `nj-crashes` queue and roles.
JOBDEFS: dict[str, dict] = cfg.require_object("jobdefs")
ARCH_TAGS = {"ARM64": "arm64", "X86_64": "amd64"}
# GitHub repo whose `main`-branch workflows may push images to the ECR repo
# (`.github/workflows/batch-image.yml`, via OIDC). Unset: no push role (legacy
# RAC stack, whose images were built locally).
GHA_IMAGE_REPO = cfg.get("gha_image_repo")

# --- Default-VPC networking (matches dvx.batch; dedicated VPC is a later hardening) ---
default_vpc = aws.ec2.get_vpc(default=True)
subnets = aws.ec2.get_subnets(filters=[aws.ec2.GetSubnetsFilterArgs(
    name="vpc-id", values=[default_vpc.id])])
default_sg = aws.ec2.get_security_group(vpc_id=default_vpc.id, name="default")

ECS_TASKS_TRUST = json.dumps({
    "Version": "2012-10-17",
    "Statement": [{
        "Effect": "Allow",
        "Principal": {"Service": "ecs-tasks.amazonaws.com"},
        "Action": "sts:AssumeRole",
    }],
})

# --- Execution role: ECS agent (image pull + logs + read the injected secret) ---
execution_role = aws.iam.Role(
    "execution-role",
    name="nj-crashes-batch-execution",
    assume_role_policy=ECS_TASKS_TRUST,
)
aws.iam.RolePolicyAttachment(
    "execution-ecs-policy",
    role=execution_role.name,
    policy_arn="arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy",
)

# --- Secrets: existing ARNs, or Pulumi-created (empty) secrets whose values are
#     set out of band (`aws secretsmanager put-secret-value`). ---
secret_arns: dict[str, pulumi.Input[str]] = {}
for env_var, spec in SECRETS.items():
    if ("arn" in spec) == ("name" in spec):
        raise ValueError(f"secret {env_var}: set exactly one of `arn` / `name`")
    if "arn" in spec:
        secret_arns[env_var] = spec["arn"]
    else:
        secret_arns[env_var] = aws.secretsmanager.Secret(
            f"secret-{spec['name'].replace('/', '-')}",
            name=spec["name"],
            recovery_window_in_days=0,
        ).arn
if secret_arns:
    aws.iam.RolePolicy(
        "execution-secrets-policy",
        role=execution_role.id,
        policy=pulumi.Output.all(*secret_arns.values()).apply(lambda arns: json.dumps({
            "Version": "2012-10-17",
            "Statement": [{
                "Effect": "Allow",
                "Action": "secretsmanager:GetSecretValue",
                "Resource": list(arns) if len(arns) > 1 else arns[0],
            }],
        })),
    )

# --- Task role: the identity the CONTAINER runs as. No static AWS keys ---
task_role = aws.iam.Role(
    "task-role",
    name="nj-crashes-batch-task",
    assume_role_policy=ECS_TASKS_TRUST,
)
if S3_BUCKET:
    aws.iam.RolePolicy(
        "task-s3-policy",
        role=task_role.id,
        policy=json.dumps({
            "Version": "2012-10-17",
            "Statement": [
                {"Effect": "Allow", "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
                 "Resource": f"arn:aws:s3:::{S3_BUCKET}"},
                {"Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"],
                 "Resource": f"arn:aws:s3:::{S3_BUCKET}/*"},
            ],
        }),
    )

# --- ECR repo. In the legacy RAC stack it pre-existed (manual-build era), so it's
#     imported there; protected so no `pulumi` op deletes the images in it. ---
repo = aws.ecr.Repository(
    "repo",
    name="nj-crashes-reproc",
    image_tag_mutability="MUTABLE",
    image_scanning_configuration=aws.ecr.RepositoryImageScanningConfigurationArgs(scan_on_push=False),
    encryption_configurations=[aws.ecr.RepositoryEncryptionConfigurationArgs(encryption_type="AES256")],
    opts=pulumi.ResourceOptions(import_="nj-crashes-reproc" if IMPORT_ECR else None, protect=True),
)

# --- Image builds run on GitHub Actions (`batch-image.yml`), not on whatever
#     machine runs `pulumi up`. The workflow assumes this role via GitHub's OIDC
#     provider (account-wide, so looked up, not owned here); trust is limited to
#     the repo's `main` branch, and the grant to pushing into this ECR repo. ---
if GHA_IMAGE_REPO:
    gh_oidc = aws.iam.get_open_id_connect_provider(url="https://token.actions.githubusercontent.com")
    image_push_role = aws.iam.Role(
        "gha-image-push-role",
        name="nj-crashes-gha-image-push",
        assume_role_policy=json.dumps({
            "Version": "2012-10-17",
            "Statement": [{
                "Effect": "Allow",
                "Principal": {"Federated": gh_oidc.arn},
                "Action": "sts:AssumeRoleWithWebIdentity",
                "Condition": {"StringEquals": {
                    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                    "token.actions.githubusercontent.com:sub": f"repo:{GHA_IMAGE_REPO}:ref:refs/heads/main",
                }},
            }],
        }),
    )
    aws.iam.RolePolicy(
        "gha-image-push-policy",
        role=image_push_role.id,
        policy=repo.arn.apply(lambda arn: json.dumps({
            "Version": "2012-10-17",
            "Statement": [
                {"Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*"},
                {"Effect": "Allow", "Resource": arn, "Action": [
                    "ecr:BatchCheckLayerAvailability",
                    "ecr:BatchGetImage",
                    "ecr:CompleteLayerUpload",
                    "ecr:DescribeImages",
                    "ecr:GetDownloadUrlForLayer",
                    "ecr:InitiateLayerUpload",
                    "ecr:PutImage",
                    "ecr:UploadLayerPart",
                ]},
            ],
        })),
    )
    pulumi.export("image_push_role_arn", image_push_role.arn)

# --- Compute environment (Fargate Spot). Service-linked role AWSServiceRoleForBatch
#     is auto-used; no instance role for Fargate. ---
compute_env = aws.batch.ComputeEnvironment(
    "spot",
    compute_environment_name="nj-crashes-spot",
    type="MANAGED",
    compute_resources=aws.batch.ComputeEnvironmentComputeResourcesArgs(
        type="FARGATE_SPOT",
        max_vcpus=16,
        subnets=subnets.ids,
        security_group_ids=[default_sg.id],
    ),
)

# --- Job queue (spot). Name == prefix, so submit(prefix='nj-crashes') targets it ---
queue = aws.batch.JobQueue(
    "spot",
    name="nj-crashes",
    state="ENABLED",
    priority=1,
    compute_environment_orders=[aws.batch.JobQueueComputeEnvironmentOrderArgs(
        order=1, compute_environment=compute_env.arn)],
)


def _container_props(args: dict) -> str:
    env = [{"name": "PYTHONFAULTHANDLER", "value": "1"}, *({"name": k, "value": v} for k, v in ENV.items())]
    props = {
        "image": args["image"],
        "runtimePlatform": {"operatingSystemFamily": "LINUX", "cpuArchitecture": args["arch"]},
        "resourceRequirements": [
            {"type": "VCPU", "value": VCPU},
            {"type": "MEMORY", "value": MEMORY_MIB},
        ],
        "executionRoleArn": args["exec_arn"],
        "jobRoleArn": args["task_arn"],       # ← the container's identity; no AWS_* env
        "environment": env,
        "networkConfiguration": {"assignPublicIp": "ENABLED"},
        "fargatePlatformConfiguration": {"platformVersion": "LATEST"},
        "ephemeralStorage": {"sizeInGiB": 100},
        "logConfiguration": {
            "logDriver": "awslogs",
            "options": {
                "awslogs-group": args["log_group"],
                "awslogs-region": REGION,
                "awslogs-stream-prefix": PREFIX,
            },
        },
    }
    if args["secrets"]:
        props["secrets"] = [{"name": k, "valueFrom": v} for k, v in args["secrets"].items()]
    return json.dumps(props)


def _image(name: str, spec: dict, arch: str) -> pulumi.Input[str]:
    """The jobdef's image URI: a prebuilt `image`, or `ref`'s image in ECR,
    pinned to its digest (`<repo>:<tag>@sha256:…`). A `ref` whose image isn't
    pushed yet fails the lookup: run `gh workflow run batch-image.yml -r main
    -f ref=<sha>` first."""
    if ("ref" in spec) == ("image" in spec):
        raise ValueError(f"jobdef {name}: set exactly one of `ref` / `image`")
    if "image" in spec:
        return spec["image"]
    tag = f"{spec['ref'][:11]}-{ARCH_TAGS[arch]}"
    image = aws.ecr.get_image_output(repository_name=repo.name, image_tag=tag)
    return pulumi.Output.concat(repo.repository_url, ":", tag, "@", image.image_digest)


# --- Job definitions: one per `jobdefs` entry; name == the submit `prefix`, and
#     `dvx.batch.submit` reads logs from `/<prefix>/batch`. The `nj-crashes`
#     entry keeps its original resource names so existing state isn't replaced. ---
job_defs = {}
for name, spec in JOBDEFS.items():
    arch = spec["arch"]
    suffix = "" if name == PREFIX else f"-{name}"
    log_group = aws.cloudwatch.LogGroup(
        f"log-group{suffix}",
        name=f"/{name}/batch",
        retention_in_days=30,
    )
    job_defs[name] = aws.batch.JobDefinition(
        f"jobdef{suffix}",
        name=name,
        type="container",
        platform_capabilities=["FARGATE"],
        # Fargate Spot reclaims are frequent; retry on interruption, exit on any
        # genuine failure (so a real bug doesn't burn attempts).
        retry_strategy=aws.batch.JobDefinitionRetryStrategyArgs(
            attempts=3,
            evaluate_on_exits=[
                aws.batch.JobDefinitionRetryStrategyEvaluateOnExitArgs(
                    action="RETRY", on_status_reason="Your Spot Task*"),   # Spot reclaim
                aws.batch.JobDefinitionRetryStrategyEvaluateOnExitArgs(
                    action="EXIT", on_reason="*"),
            ],
        ),
        container_properties=pulumi.Output.all(
            image=_image(name, spec, arch),
            arch=arch,
            secrets=pulumi.Output.all(**secret_arns) if spec.get("secrets") else {},
            log_group=log_group.name,
            exec_arn=execution_role.arn,
            task_arn=task_role.arn,
        ).apply(_container_props),
    )

pulumi.export("queue", queue.name)
pulumi.export("job_definitions", {name: jd.arn for name, jd in job_defs.items()})
pulumi.export("execution_role_arn", execution_role.arn)
pulumi.export("task_role_arn", task_role.arn)
