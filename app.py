from flask import Flask, render_template, jsonify, request
import feedparser
import requests
import time
import logging

app = Flask(__name__)

# Configure logging
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')

FEED_URL = "https://docs.cloud.google.com/feeds/bigquery-release-notes.xml"

# In-memory cache for feed data
feed_cache = {
    "data": None,
    "last_fetched": 0
}
CACHE_DURATION_SECONDS = 300  # 5 minutes cache

def fetch_and_parse_feed(force_refresh=False):
    current_time = time.time()
    
    # Return cache if valid and not force refreshing
    if not force_refresh and feed_cache["data"] and (current_time - feed_cache["last_fetched"] < CACHE_DURATION_SECONDS):
        logging.info("Serving BigQuery release notes from cache.")
        return feed_cache["data"], False

    logging.info(f"Fetching fresh BigQuery release notes from {FEED_URL}...")
    try:
        # Fetch the feed with a 10 seconds timeout
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
        response = requests.get(FEED_URL, headers=headers, timeout=10)
        response.raise_for_status()
        
        # Parse feed with feedparser
        feed = feedparser.parse(response.content)
        
        if feed.bozo:
            logging.warning(f"Feed parsing warning (bozo): {feed.bozo_exception}")
            
        entries = []
        for entry in feed.entries:
            entries.append({
                "id": entry.get("id", ""),
                "title": entry.get("title", "Unknown Date"),
                "link": entry.get("link", ""),
                "updated": entry.get("updated", ""),
                "summary": entry.get("summary", "")
            })
            
        # Update cache
        feed_cache["data"] = entries
        feed_cache["last_fetched"] = current_time
        logging.info(f"Successfully fetched and parsed {len(entries)} entries.")
        return entries, True
        
    except Exception as e:
        logging.error(f"Error fetching feed: {str(e)}")
        # Fall back to expired cache if available
        if feed_cache["data"]:
            logging.info("Returning expired cache as fallback due to request error.")
            return feed_cache["data"], False
        raise e

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/releases")
def get_releases():
    force_refresh = request.args.get("refresh", "false").lower() == "true"
    try:
        entries, is_fresh = fetch_and_parse_feed(force_refresh=force_refresh)
        return jsonify({
            "success": True,
            "count": len(entries),
            "is_fresh": is_fresh,
            "last_fetched": feed_cache["last_fetched"],
            "entries": entries
        })
    except Exception as e:
        return jsonify({
            "success": False,
            "error": f"Failed to retrieve release notes: {str(e)}"
        }), 500

if __name__ == "__main__":
    # Run locally on port 5000
    app.run(host="127.0.0.1", port=5000, debug=True)
