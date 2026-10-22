"""Real HTTP read load. Run only against the isolated demo database."""
import argparse
import concurrent.futures
import http.cookiejar
import json
import time
import urllib.request
from pathlib import Path


def client(base, username, password):
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    csrf = json.load(opener.open(base + '/api/auth/csrf/'))['data']['csrf_token']
    request = urllib.request.Request(base + '/api/auth/login/', json.dumps({'username': username, 'password': password}).encode(),
        {'Content-Type': 'application/json', 'X-CSRFToken': csrf})
    opener.open(request).close()
    projects = json.load(opener.open(base + '/api/projects/'))['data']
    return opener, projects[0]['id']


def run_user(base, number, requests, password):
    opener, project = client(base, f'load_user_{number}', password)
    samples = []
    for index in range(requests):
        started = time.perf_counter()
        path = f'/api/projects/{project}/tasks/?status=todo' if index % 2 == 0 else f'/api/projects/{project}/stats/'
        response = opener.open(base + path, timeout=15)
        payload = json.load(response)
        if response.status != 200 or 'data' not in payload:
            raise RuntimeError('Bad response')
        samples.append((time.perf_counter() - started) * 1000)
    return samples


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', default='http://127.0.0.1:8010')
    parser.add_argument('--users', type=int, default=20)
    parser.add_argument('--requests', type=int, default=20)
    parser.add_argument('--output', default='artifacts/load-test.json')
    args = parser.parse_args()
    import os
    password = os.environ['DEMO_PASSWORD']
    started = time.perf_counter()
    errors, samples = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.users) as executor:
        futures = [executor.submit(run_user, args.base, n, args.requests, password) for n in range(args.users)]
        for future in concurrent.futures.as_completed(futures):
            try:
                samples.extend(future.result())
            except Exception as exc:
                errors.append(str(exc))
    samples.sort()
    result = {'users': args.users, 'expected_requests': args.users * args.requests, 'successful_requests': len(samples),
        'errors': errors, 'elapsed_seconds': round(time.perf_counter() - started, 2),
        'p95_ms': round(samples[int((len(samples) - 1) * .95)], 2) if samples else None,
        'max_ms': round(max(samples), 2) if samples else None}
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if errors or len(samples) != args.users * args.requests or result['p95_ms'] > 1000:
        raise SystemExit(1)
