#!/bin/sh
# Deploys KaasuPesu to Cloud Run with live calls on, as a public HTTPS link. No test runs it: it creates cloud
# resources in the owner's project and spends its credit, so it runs only with the owner's OK.
# In order:
#   1. enables Cloud Run, Cloud Build and Artifact Registry (Vertex AI is on already);
#   2. creates the service account kaasupesu-live with only the Vertex AI user role: the service signs in as it, no key;
#   3. prints the files the upload would send (.gcloudignore names them) and asks before it goes on;
#   4. builds the image from the Dockerfile in Cloud Build and runs one instance with the spend caps below;
#   5. reads back the service's two names and sets PUBLIC_HOST to them, so the server answers on them.
# One instance, always on (min 1), because a cold server's first Gemini request was slow (the 6 Dec logs); an idle instance
# costs a few dollars a week. It stays at one instance, because nobody tested two (decision 0006).
# Redis (optional, decision 0006): if REDIS_URL is set in the shell or on a REDIS_URL= line of .env, it goes to Cloud Run as
# a variable and the call tickets, the caps and the speech cache are shared and survive a restart. Without it they live in
# memory. Only that line of .env is read (the file is never sourced), and the URL is never printed. If VPC_NETWORK and
# VPC_SUBNET are set, the service gets Direct VPC egress for private ranges only, so Gemini keeps the internet. The longest call is 3 minutes and the request
# timeout 10 minutes, so a call is never cut by Cloud Run. Worst case at these caps (30 calls a day, each a 3-minute
# call) is about USD 5 a day of Gemini audio at list price; a typical demo call costs about USD 0.01.
# Needs: gcloud signed in as the project owner (the configuration kaasupesu), and GOOGLE_CLOUD_PROJECT set or in .env.
# Run: sh scripts/deploy-cloud-run.sh
set -eu
cd "$(dirname "$0")/.."

PROJECT="${GOOGLE_CLOUD_PROJECT:-$(sed -n 's/^GOOGLE_CLOUD_PROJECT=//p' .env 2>/dev/null)}"
# Only the REDIS_URL line of .env is read, as server.js reads it: spaces around the = sign are allowed, and so are quotes
# around the value. A line end of Windows and spaces at the end are dropped.
REDIS_URL="${REDIS_URL:-$(sed -n 's/^[[:space:]]*REDIS_URL[[:space:]]*=[[:space:]]*//p' .env 2>/dev/null | head -n 1 | sed -e 's/[[:space:]]*$//' -e "s/^[\"']//" -e "s/[\"']\$//")}"
# The variables go to gcloud with ; between them, so a URL with a ; cannot be sent. The message never shows the URL.
case "$REDIS_URL" in *\;*) echo "REDIS_URL contains a semicolon, which the deploy uses as a separator. Write it as %3B in the URL. Nothing was deployed."; exit 1;; esac
REGION="${GOOGLE_CLOUD_LOCATION:-asia-south1}"
SERVICE=kaasupesu
ACCOUNT="kaasupesu-live@${PROJECT}.iam.gserviceaccount.com"
# Gemini TTS speaks every line and Gemini listening hears the owner's voice notes, each with its own daily cap.
CAPS="LIVE_MAX_CALLS=2;LIVE_CALLS_PER_DAY=30;LIVE_CALL_MAX_S=180;GEMINI_TTS=1;GEMINI_TTS_PER_DAY=1000;GEMINI_STT=1;GEMINI_STT_PER_DAY=300;GEMINI_READ=1;GEMINI_READ_PER_DAY=300"
ENV_VARS="LIVE_CALLS=1;GOOGLE_CLOUD_PROJECT=$PROJECT;GOOGLE_CLOUD_LOCATION=$REGION;$CAPS"
[ -z "$REDIS_URL" ] || ENV_VARS="$ENV_VARS;REDIS_URL=$REDIS_URL"
VPC=""
[ -z "${VPC_NETWORK:-}" ] || [ -z "${VPC_SUBNET:-}" ] || VPC="--network $VPC_NETWORK --subnet $VPC_SUBNET --vpc-egress private-ranges-only"
[ -n "$PROJECT" ] || { echo "Set GOOGLE_CLOUD_PROJECT (or put it in .env)."; exit 1; }

echo "Project: $PROJECT, region: $REGION, account: $(gcloud config get-value account 2>/dev/null)"
if [ -n "$REDIS_URL" ]; then echo "Redis: on (the URL is not shown)"; else echo "Redis: off (the state stays in memory)"; fi
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --project "$PROJECT"

if ! gcloud iam service-accounts describe "$ACCOUNT" --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create kaasupesu-live --project "$PROJECT" --display-name "KaasuPesu live calls"
fi
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$ACCOUNT" \
  --role roles/aiplatform.user --condition None >/dev/null

echo "These files go to Cloud Build:"
gcloud meta list-files-for-upload
printf 'Deploy %s to %s in %s? [y/N] ' "$SERVICE" "$PROJECT" "$REGION"
read -r answer
[ "$answer" = y ] || { echo "Stopped. Nothing was uploaded."; exit 1; }

# Cloud Run answers on two names: SERVICE-PROJECTNUMBER.REGION.run.app and the one in status.url. A redeploy knows both
# before it starts, so PUBLIC_HOST goes in with the deploy and the new revision never answers 403 on them. On 13 Dec the
# Mac slept between two steps, and a revision had no PUBLIC_HOST for 2.5 hours. Only a new service gets it afterwards.
NUMBER=$(gcloud projects describe "$PROJECT" --format 'value(projectNumber)')
hosts_for() {
  HOSTS="${SERVICE}-${NUMBER}.${REGION}.run.app"
  SHOWN_HOST="${1#https://}"
  [ -z "$SHOWN_HOST" ] || [ "$SHOWN_HOST" = "$HOSTS" ] || HOSTS="$HOSTS,$SHOWN_HOST"
}
SHOWN=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)' 2>/dev/null || true)
if [ -n "$SHOWN" ]; then hosts_for "$SHOWN"; ENV_VARS="$ENV_VARS;PUBLIC_HOST=$HOSTS"; fi

gcloud run deploy "$SERVICE" --source . --project "$PROJECT" --region "$REGION" \
  --service-account "$ACCOUNT" --allow-unauthenticated \
  --min-instances 1 --max-instances 1 --concurrency 20 --timeout 600 --cpu 1 --memory 512Mi $VPC \
  --set-env-vars "^;^$ENV_VARS"

if [ -z "$SHOWN" ]; then
  SHOWN=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)')
  hosts_for "$SHOWN"
  gcloud run services update "$SERVICE" --project "$PROJECT" --region "$REGION" --update-env-vars "^;^PUBLIC_HOST=$HOSTS"
fi

echo "Live at $SHOWN (also https://${SERVICE}-${NUMBER}.${REGION}.run.app)"
echo "Check: curl -s $SHOWN/api/config   (live must be true)"
