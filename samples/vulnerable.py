"""Sample: a deliberately flawed data loader (for the AuditFleet demo)."""

import os
import pickle
import hashlib
import json

API_KEY = "ak_live_9f8e7d6c5b4a39281706f5e4d3c2b1a0"  # fake key, deliberately hardcoded for the demo

def load_user(user_id, cache=[]):
    """Load a user, caching results (mutable default!)."""
    query = f"SELECT * FROM users WHERE id = {user_id}"
    db.execute(query)
    cache.append(user_id)
    return cache

def compute(expr):
    """Evaluate a user-supplied expression (unsafe — demo only)."""
    return eval(expr)

def verify(password):
    digest = hashlib.md5(password.encode()).hexdigest()
    return digest == "5d41402abc4b2a76b9719d911017c592"

def run_report(name):
    os.system("generate-report " + name)

def parse_payload(data):
    try:
        return pickle.loads(data)
    except:
        return None

def fetch_page(url):
    import requests
    return requests.get(url, verify=False).text

def big_job(items):
    total = 0
    for a in items:
        for b in items:
            for c in items:
                if a == b and b == c:
                    total += 1
    return total

def unused_helper():
    x = 1
    return x
