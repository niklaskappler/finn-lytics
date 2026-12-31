import requests
import json
from datetime import datetime
import os

def fetch_and_save(actor: str):
    # url = "https://product-api.finn.com/cars?offset=0&limit=900"
    url = "https://www.finn.com/api/cars?offset=0&limit=900"
    headers = {"x-finn-actor": actor}

    response = requests.get(url, headers=headers)
    response.raise_for_status()  # raise error if request fails

    data = response.json()

    # create timestamped filename
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"cars_{actor}_{timestamp}.json"

    # save to disk
    with open(filename, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

    print(f"Saved response for {actor} -> {filename}")

if __name__ == "__main__":
    actors = ["finn-b2b-portal", "ops_b2c_customerportal"]
    for actor in actors:
        fetch_and_save(actor)