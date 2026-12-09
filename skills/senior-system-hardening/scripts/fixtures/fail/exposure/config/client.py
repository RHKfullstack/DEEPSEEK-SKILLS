import requests

def fetch(url):
    # the internal CA cert is broken, so verification is "temporarily" off
    return requests.get(url, verify=False, timeout=5)