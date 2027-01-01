terraform {
  required_providers {
    kubectl = {
      source  = "gavinbunney/kubectl"
      version = "~> 1.14"
    }
  }
}

locals {
  kube = yamldecode(var.kubeconfig)
}

provider "kubectl" {
  load_config_file       = false
  apply_retry_count      = 5
  host                   = local.kube.clusters[0].cluster.server
  cluster_ca_certificate = base64decode(local.kube.clusters[0].cluster["certificate-authority-data"])
  client_certificate     = base64decode(local.kube.users[0].user["client-certificate-data"])
  client_key             = base64decode(local.kube.users[0].user["client-key-data"])
}

# metrics-server required for HPA to function in KinD
resource "kubectl_manifest" "metrics_server" {
  wait_for_rollout = false
  yaml_body        = <<-YAML
    apiVersion: apps/v1
    kind: Deployment
    metadata:
      name: metrics-server
      namespace: kube-system
      labels:
        k8s-app: metrics-server
    spec:
      selector:
        matchLabels:
          k8s-app: metrics-server
      template:
        metadata:
          labels:
            k8s-app: metrics-server
        spec:
          hostNetwork: true
          containers:
            - name: metrics-server
              image: registry.k8s.io/metrics-server/metrics-server:v0.7.2
              args:
                - --cert-dir=/tmp
                - --secure-port=10250
                - --kubelet-preferred-address-types=InternalIP
                - --kubelet-use-node-status-port
                - --metric-resolution=15s
                - --kubelet-insecure-tls
              ports:
                - containerPort: 10250
                  name: https
                  protocol: TCP
              resources:
                requests:
                  cpu: 100m
                  memory: 200Mi
  YAML
}

resource "kubectl_manifest" "metrics_server_service" {
  yaml_body  = <<-YAML
    apiVersion: v1
    kind: Service
    metadata:
      name: metrics-server
      namespace: kube-system
      labels:
        k8s-app: metrics-server
    spec:
      ports:
        - name: https
          port: 443
          protocol: TCP
          targetPort: https
      selector:
        k8s-app: metrics-server
  YAML
  depends_on = [kubectl_manifest.metrics_server]
}

resource "kubectl_manifest" "metrics_server_apiservice" {
  wait_for_rollout = false
  yaml_body        = <<-YAML
    apiVersion: apiregistration.k8s.io/v1
    kind: APIService
    metadata:
      name: v1beta1.metrics.k8s.io
    spec:
      service:
        name: metrics-server
        namespace: kube-system
      group: metrics.k8s.io
      version: v1beta1
      insecureSkipTLSVerify: true
      groupPriorityMinimum: 100
      versionPriority: 100
  YAML
  depends_on       = [kubectl_manifest.metrics_server_service]
}

resource "kubectl_manifest" "namespace" {
  yaml_body = file("${var.k8s_manifests_path}/namespace.yaml")
}

resource "kubectl_manifest" "configmap" {
  yaml_body  = file("${var.k8s_manifests_path}/config/configmap.yaml")
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "secret" {
  yaml_body = templatefile("${var.k8s_manifests_path}/config/secret.yaml", {
    jwt_secret                  = var.jwt_secret
    db_password                 = var.db_password
    jwt_public_key              = var.jwt_public_key
    webhook_secret              = var.webhook_secret
    database_url                = var.enable_local_database ? "postgresql://${var.db_user}:${var.db_password}@postgres-service:5432/${var.db_name}?schema=public" : var.database_url
    db_host                     = var.enable_local_database ? "postgres-service" : ""
    db_port                     = "5432"
    db_name                     = var.db_name
    db_user                     = var.db_user
    db_sslmode                  = var.enable_local_database ? "disable" : "require"
    seed_admin_email            = var.seed_admin_email
    seed_admin_password         = var.seed_admin_password
    seed_recepcionista_password = var.seed_recepcionista_password
    seed_mecanico_password      = var.seed_mecanico_password
    docdb_uri                   = var.enable_local_database ? "mongodb://read-model-service.async-furious.svc.cluster.local:27017" : ""
  })
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "db_pvc" {
  count      = var.enable_local_database ? 1 : 0
  yaml_body  = file("${var.k8s_manifests_path}/database/pvc.yaml")
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "db_service" {
  count      = var.enable_local_database ? 1 : 0
  yaml_body  = file("${var.k8s_manifests_path}/database/service.yaml")
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "db_statefulset" {
  count      = var.enable_local_database ? 1 : 0
  yaml_body  = file("${var.k8s_manifests_path}/database/statefulset.yaml")
  depends_on = [kubectl_manifest.configmap, kubectl_manifest.secret, kubectl_manifest.db_pvc]
}

resource "kubectl_manifest" "read_model" {
  for_each   = var.enable_local_database ? { for i, doc in split("\n---\n", file("${var.k8s_manifests_path}/database/read-model.yaml")) : i => doc } : {}
  yaml_body  = each.value
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "app_deployment" {
  wait_for_rollout = false
  yaml_body = templatefile("${var.k8s_manifests_path}/app/deployment.yaml", {
    app_image    = var.app_image
    app_replicas = var.app_replicas
  })
  depends_on = [kubectl_manifest.configmap, kubectl_manifest.secret]
}

resource "kubectl_manifest" "app_service" {
  yaml_body  = file("${var.k8s_manifests_path}/app/service.yaml")
  depends_on = [kubectl_manifest.namespace]
}

resource "kubectl_manifest" "target_group_binding" {
  count      = var.target_group_arn == "" ? 0 : 1
  yaml_body  = templatefile("${var.k8s_manifests_path}/app/target-group-binding.yaml", { target_group_arn = var.target_group_arn })
  depends_on = [kubectl_manifest.app_service]
}

resource "kubectl_manifest" "app_hpa" {
  yaml_body  = file("${var.k8s_manifests_path}/app/hpa.yaml")
  depends_on = [kubectl_manifest.app_deployment]
}
