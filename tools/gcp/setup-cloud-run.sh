#!/usr/bin/env bash
# One-time Google Cloud setup for شطرنج العرب, run in Cloud Shell (shell.cloud.google.com) with
# the project selected. Safe to run again. It creates no long-lived keys: GitHub Actions signs in
# with Workload Identity Federation, and only from the main branch of novence974/arab-chess.
set -uo pipefail

REPO="novence974/arab-chess"
REGION="europe-west1"
SA_NAME="arab-chess-deployer"
PROJECT_ID="$(gcloud config get-value project 2>/dev/null)"
[ -n "$PROJECT_ID" ] || { echo "اختر المشروع أولاً: gcloud config set project <PROJECT_ID>"; exit 1; }
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
SA_EMAIL="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
echo "المشروع: $PROJECT_ID ($PROJECT_NUMBER)"

echo "1/6 تفعيل الخدمات..."
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com billingbudgets.googleapis.com cloudbilling.googleapis.com

echo "2/6 مستودع الصور..."
gcloud artifacts repositories describe arab-chess --location="$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create arab-chess --repository-format=docker --location="$REGION" --description="Arab Chess images"

echo "3/6 حساب النشر وصلاحياته..."
gcloud iam service-accounts describe "$SA_EMAIL" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$SA_NAME" --display-name="Arab Chess deploy and runtime"
for role in roles/run.admin roles/artifactregistry.writer roles/secretmanager.admin roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA_EMAIL" --role="$role" --condition=None --quiet >/dev/null
done

echo "4/6 ربط GitHub بلا مفاتيح (Workload Identity Federation)..."
gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe github --location=global --workload-identity-pool=github >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools providers create-oidc github --location=global --workload-identity-pool=github \
       --display-name="GitHub" --issuer-uri="https://token.actions.githubusercontent.com" \
       --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
       --attribute-condition="assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" --quiet >/dev/null

echo "5/6 تنبيه ميزانية 5 دولارات (تنبيه بالبريد فقط، لا يوقف الصرف)..."
BILLING="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingAccountName)' 2>/dev/null | sed 's#billingAccounts/##')"
if [ -z "$BILLING" ]; then
  echo "  تنبيه: المشروع غير مربوط بحساب فوترة. اربطه من Billing ثم شغّل هذا الأمر مرة ثانية."
elif gcloud billing budgets list --billing-account="$BILLING" --format='value(displayName)' 2>/dev/null | grep -qx "Arab Chess"; then
  echo "  التنبيه موجود."
else
  gcloud billing budgets create --billing-account="$BILLING" --display-name="Arab Chess" --budget-amount=5USD \
    --filter-projects="projects/$PROJECT_ID" --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 \
    || echo "  لم يُنشأ التنبيه تلقائياً. أنشئه من Billing ← Budgets & alerts."
fi

echo "6/6 تم. أضف هذه القيم الثلاث في أسرار GitHub:"
echo
echo "GCP_PROJECT_ID      = $PROJECT_ID"
echo "GCP_WIF_PROVIDER    = projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github"
echo "GCP_SERVICE_ACCOUNT = $SA_EMAIL"
