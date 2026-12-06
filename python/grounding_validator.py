import datetime
import json
import sys
from zoneinfo import ZoneInfo, available_timezones

CITY_TIMEZONE_MAP = {
    "india": "Asia/Kolkata",
    "delhi": "Asia/Kolkata",
    "new delhi": "Asia/Kolkata",
    "mumbai": "Asia/Kolkata",
    "bengaluru": "Asia/Kolkata",
    "bangalore": "Asia/Kolkata",
    "kolkata": "Asia/Kolkata",
    "chennai": "Asia/Kolkata",
    "hyderabad": "Asia/Kolkata",
    "pune": "Asia/Kolkata",
    "jaipur": "Asia/Kolkata",
    "lucknow": "Asia/Kolkata",
    "patna": "Asia/Kolkata",
    "bhopal": "Asia/Kolkata",
    "indore": "Asia/Kolkata",
    "varanasi": "Asia/Kolkata",
    "ahmedabad": "Asia/Kolkata",
    "chandigarh": "Asia/Kolkata",
    "shimla": "Asia/Kolkata",
    "srinagar": "Asia/Kolkata",
    "ist": "Asia/Kolkata",
    "भारत": "Asia/Kolkata",
    "दिल्ली": "Asia/Kolkata",
    "नई दिल्ली": "Asia/Kolkata",
    "मुंबई": "Asia/Kolkata",
    "जयपुर": "Asia/Kolkata",
    "कोलकाता": "Asia/Kolkata",
    "चेन्नई": "Asia/Kolkata",
    "बेंगलुरु": "Asia/Kolkata",
    "लखनऊ": "Asia/Kolkata",
    "पटना": "Asia/Kolkata",
    "वाराणसी": "Asia/Kolkata",
    "nepal": "Asia/Kathmandu",
    "kathmandu": "Asia/Kathmandu",
    "bangladesh": "Asia/Dhaka",
    "dhaka": "Asia/Dhaka",
    "pakistan": "Asia/Karachi",
    "karachi": "Asia/Karachi",
    "lahore": "Asia/Karachi",
    "sri lanka": "Asia/Colombo",
    "colombo": "Asia/Colombo",
    "uae": "Asia/Dubai",
    "dubai": "Asia/Dubai",
    "दुबई": "Asia/Dubai",
    "abu dhabi": "Asia/Dubai",
    "saudi arabia": "Asia/Riyadh",
    "riyadh": "Asia/Riyadh",
    "singapore": "Asia/Singapore",
    "सिंगापुर": "Asia/Singapore",
    "japan": "Asia/Tokyo",
    "tokyo": "Asia/Tokyo",
    "टोक्यो": "Asia/Tokyo",
    "osaka": "Asia/Tokyo",
    "korea": "Asia/Seoul",
    "south korea": "Asia/Seoul",
    "seoul": "Asia/Seoul",
    "china": "Asia/Shanghai",
    "beijing": "Asia/Shanghai",
    "shanghai": "Asia/Shanghai",
    "hong kong": "Asia/Hong_Kong",
    "thailand": "Asia/Bangkok",
    "bangkok": "Asia/Bangkok",
    "uk": "Europe/London",
    "united kingdom": "Europe/London",
    "england": "Europe/London",
    "london": "Europe/London",
    "लंदन": "Europe/London",
    "france": "Europe/Paris",
    "paris": "Europe/Paris",
    "पेरिस": "Europe/Paris",
    "germany": "Europe/Berlin",
    "berlin": "Europe/Berlin",
    "munich": "Europe/Berlin",
    "italy": "Europe/Rome",
    "rome": "Europe/Rome",
    "spain": "Europe/Madrid",
    "madrid": "Europe/Madrid",
    "russia": "Europe/Moscow",
    "moscow": "Europe/Moscow",
    "turkey": "Europe/Istanbul",
    "istanbul": "Europe/Istanbul",
    "usa": "America/New_York",
    "us": "America/New_York",
    "united states": "America/New_York",
    "new york": "America/New_York",
    "न्यूयॉर्क": "America/New_York",
    "nyc": "America/New_York",
    "washington": "America/New_York",
    "boston": "America/New_York",
    "miami": "America/New_York",
    "chicago": "America/Chicago",
    "texas": "America/Chicago",
    "dallas": "America/Chicago",
    "houston": "America/Chicago",
    "denver": "America/Denver",
    "los angeles": "America/Los_Angeles",
    "san francisco": "America/Los_Angeles",
    "seattle": "America/Los_Angeles",
    "california": "America/Los_Angeles",
    "canada": "America/Toronto",
    "toronto": "America/Toronto",
    "vancouver": "America/Vancouver",
    "brazil": "America/Sao_Paulo",
    "sao paulo": "America/Sao_Paulo",
    "australia": "Australia/Sydney",
    "sydney": "Australia/Sydney",
    "melbourne": "Australia/Melbourne",
    "new zealand": "Pacific/Auckland",
    "auckland": "Pacific/Auckland",
    "utc": "UTC",
    "gmt": "UTC",
}

_ALL_ZONES = sorted(available_timezones())


def resolve_timezone(location: str | None = None, timezone_name: str | None = None) -> str:
    if timezone_name and isinstance(timezone_name, str):
        tz_clean = timezone_name.strip()
        if tz_clean in _ALL_ZONES:
            return tz_clean
        try:
            ZoneInfo(tz_clean)
            return tz_clean
        except Exception:
            pass

    if location and isinstance(location, str):
        loc_clean = location.strip().lower()
        if loc_clean in CITY_TIMEZONE_MAP:
            return CITY_TIMEZONE_MAP[loc_clean]

        # Match exact city component in IANA zones (e.g., "Tokyo" -> "Asia/Tokyo", "Los Angeles" -> "America/Los_Angeles")
        slug = loc_clean.replace(" ", "_")
        for zone in _ALL_ZONES:
            tail = zone.split("/")[-1].lower()
            if tail == slug:
                return zone
        for zone in _ALL_ZONES:
            if slug in zone.lower():
                return zone

    return "Asia/Kolkata"


def get_global_datetime(location: str | None = None, timezone_name: str | None = None) -> dict:
    tz_id = resolve_timezone(location, timezone_name)
    try:
        tz = ZoneInfo(tz_id)
    except Exception:
        tz_id = "Asia/Kolkata"
        tz = ZoneInfo(tz_id)

    now = datetime.datetime.now(tz)
    offset = now.utcoffset()
    utc_offset_str = "UTC+00:00"
    if offset is not None:
        total_minutes = int(offset.total_seconds() // 60)
        sign = "+" if total_minutes >= 0 else "-"
        abs_min = abs(total_minutes)
        hours, mins = divmod(abs_min, 60)
        utc_offset_str = f"UTC{sign}{hours:02d}:{mins:02d}"

    dst = now.dst()
    is_dst = bool(dst and dst.total_seconds() > 0)

    return {
        "status": "success",
        "location": location or tz_id,
        "timezone": tz_id,
        "date": now.strftime("%Y-%m-%d"),
        "formattedDate": now.strftime("%A, %d %B %Y"),
        "weekday": now.strftime("%A"),
        "time24": now.strftime("%H:%M:%S"),
        "time12": now.strftime("%I:%M:%S %p"),
        "utcOffset": utc_offset_str,
        "dstActive": is_dst,
        "iso": now.isoformat(),
        "unixTimestamp": int(now.timestamp()),
        "engine": "python-datetime-zoneinfo",
    }


def get_datetime():
    now_ist = datetime.datetime.now(ZoneInfo("Asia/Kolkata"))
    return {
        "date": str(now_ist.date()),
        "time": now_ist.strftime("%H:%M:%S"),
        "timezone": "Asia/Kolkata",
        "formattedDate": now_ist.strftime("%A, %d %B %Y"),
        "time12": now_ist.strftime("%I:%M:%S %p"),
        "engine": "python-datetime-zoneinfo",
    }


def get_location():
    return {"location": "India", "region": "Asia/Kolkata"}


def run():
    try:
        input_data = sys.stdin.read()
        if not input_data:
            return

        args = json.loads(input_data)
        command = args.get("command")
        params = args.get("params", {}) or {}

        if command == "get_datetime":
            print(json.dumps(get_datetime(), ensure_ascii=False))
        elif command == "get_global_datetime":
            result = get_global_datetime(
                location=params.get("location"),
                timezone_name=params.get("timezone"),
            )
            print(json.dumps(result, ensure_ascii=False))
        elif command == "get_location":
            print(json.dumps(get_location(), ensure_ascii=False))
        else:
            print(json.dumps({"error": "Unknown command"}))
    except Exception as e:
        print(json.dumps({"error": str(e)}))


if __name__ == "__main__":
    run()
