import requests
import json
import time
import os
from datetime import datetime


def fetch_data(base_url, offset, limit):
    """Fetch data from the API with pagination."""
    results = []
    params = {"offset": offset, "limit": limit}
    
    while True:
        response = requests.get(base_url, params=params)
        if response.status_code != 200:
            print(f"Failed to fetch data: {response.status_code}")
            break
        
        data = response.json()
        cars = data.get("cars", [])
        results.extend(cars)
        
        total_results = data.get("total_results", 0)
        save_to_file(data, params["offset"])
        
        if params["offset"] + limit >= total_results:
            break
        
        params["offset"] += limit
        time.sleep(1)  # Small delay to avoid hitting rate limits

def save_to_file(data, offset):
    """Save JSON response to a file with a timestamp and offset."""
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"finn_cars_offset{offset}_{timestamp}.json"
    
    os.makedirs("/Users/niklaskappler/Projects/niklaskappler/finn-lytics/data", exist_ok=True)
    file_path = os.path.join("/Users/niklaskappler/Projects/niklaskappler/finn-lytics/data", filename)
    
    with open(file_path, "w", encoding="utf-8") as file:
        json.dump(data, file, indent=4)
    
    print(f"Saved data to {file_path}")

def main():
    """Run the API crawling once."""
    base_url = "https://product-api.finn.com/cars"
    offset = 171
    limit = 9
    
    print(f"Fetching data at {datetime.now()}...")
    fetch_data(base_url, offset, limit)
    print("Crawling completed.")

if __name__ == "__main__":
    main()
