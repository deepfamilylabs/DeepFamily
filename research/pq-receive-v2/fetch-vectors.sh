#!/bin/sh
set -eu
cd "$(dirname "$0")"
base=https://raw.githubusercontent.com/usnistgov/ACVP-Server/master/gen-val/json-files
curl --fail --silent --show-error --location "$base/ML-KEM-keyGen-FIPS203/internalProjection.json" -o keygen.json
curl --fail --silent --show-error --location "$base/ML-KEM-encapDecap-FIPS203/internalProjection.json" -o encap.json
printf '%s\n' '1708c2d54d17a53577cd56694c002ef7a6687baaf05d567a077fee770a56d713  keygen.json' '42d4cf0816c9998fd43259ffd28773944be096a94dff2140346fa3f6de75f055  encap.json' | sha256sum -c -
