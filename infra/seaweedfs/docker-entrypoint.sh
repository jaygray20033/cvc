#!/bin/sh
# Generate the SeaweedFS S3 identity config from env, then start the S3 gateway.
# P5.23: `cvc-public` allows anonymous Read ONLY (served & cached via Nginx
# `/public-media/`), whereas `cvc-private` has ZERO anonymous permissions and
# is strictly reachable via short-lived presigned URLs signed by the API.
set -e
: "${S3_ACCESS_KEY:?set S3_ACCESS_KEY}"
: "${S3_SECRET_KEY:?set S3_SECRET_KEY}"

cat > /tmp/s3.json <<EOF
{
  "identities": [
    {
      "name": "cvc",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Admin", "Read", "Write"]
    },
    {
      "name": "anonymous",
      "actions": ["Read:cvc-public"]
    }
  ]
}
EOF

exec weed server -dir=/data -volume.max=100 -s3 -s3.port=9000 -s3.config=/tmp/s3.json "$@"
