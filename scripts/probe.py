"""A single health probe, suitable for a scheduler on the deployment host."""
import argparse
import json
import sys
import urllib.error
import urllib.request

parser=argparse.ArgumentParser()
parser.add_argument('base', nargs='?', default='http://127.0.0.1:8011')
args=parser.parse_args()
try:
    with urllib.request.urlopen(args.base.rstrip('/') + '/health/',timeout=5) as response:
        payload=json.load(response)
        if response.status != 200 or payload.get('status') != 'ok':
            raise RuntimeError('Application is not ready')
    print('OK: application and database are ready')
except (urllib.error.URLError, ValueError, RuntimeError) as exc:
    print('FAIL: health probe failed',file=sys.stderr)
    raise SystemExit(1) from exc
