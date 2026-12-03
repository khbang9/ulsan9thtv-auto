"""Refresh public, completed Kim Sang-wook TV broadcasts and their Korean subtitles."""

import argparse
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.error import HTTPError
import urllib.request

import requests
from youtube_transcript_api import YouTubeTranscriptApi

from listed import DATE_NOTE, completed_card, listed_record, publications


ROOT = Path(__file__).resolve().parent.parent
CHANNEL = "UCwFcwmKmiwj69Btk0hvZF0g"
CHANNEL_URL = f"https://www.youtube.com/channel/{CHANNEL}/streams?hl=en"
FEED_URL = f"https://www.youtube.com/feeds/videos.xml?channel_id={CHANNEL}"
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}\Z")
KST = timezone(timedelta(hours=9))
MAX_NEW = 12
MAX_RETRIES = 5
TIMEOUT = 18
MAX_RESPONSE = 8_000_000


class SourceError(Exception):
    """The source did not establish a fact needed for publication."""


class WatchMetadataUnavailable(SourceError):
    """The watch response lacks readable metadata; use independent channel evidence."""


class CaptionSession(requests.Session):
    def request(self, *args, **kwargs):
        kwargs.setdefault("timeout", TIMEOUT)
        return super().request(*args, **kwargs)


def public_get(url):
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0",
        "Accept-Language": "en-US,en;q=0.8",
    })
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        body = response.read(MAX_RESPONSE + 1)
    if len(body) > MAX_RESPONSE:
        raise SourceError("SourceResponseTooLarge")
    return body.decode("utf-8")


def assigned_json(html, name):
    marker = re.search(r"\b" + name + r"\s*=\s*", html)
    if not marker:
        raise SourceError("MissingPlayerOrChannelData")
    data, _ = json.JSONDecoder().raw_decode(html[marker.end():])
    return data


def streams():
    doc = assigned_json(public_get(CHANNEL_URL), "ytInitialData")
    identity = doc.get("metadata", {}).get("channelMetadataRenderer", {}).get("externalId")
    if identity != CHANNEL:
        raise SourceError("UnverifiedChannel")
    tabs = doc["contents"]["twoColumnBrowseResultsRenderer"]["tabs"]
    for item in tabs:
        tab = item.get("tabRenderer", {})
        path = tab.get("endpoint", {}).get("commandMetadata", {}).get("webCommandMetadata", {}).get("url", "")
        if tab.get("selected") and path.split("?")[0].endswith("/streams"):
            contents = tab["content"]["richGridRenderer"]["contents"]
            break
    else:
        raise SourceError("UnverifiedLiveTab")

    ids, cards = [], {}
    for entry in contents:
        row = entry.get("richItemRenderer", {}).get("content", {})
        if not row:
            continue
        lockup = row.get("lockupViewModel", {})
        video = lockup.get("contentId") if lockup.get("contentType") == "LOCKUP_CONTENT_TYPE_VIDEO" else None
        video = video or row.get("videoRenderer", {}).get("videoId")
        if not video or not VIDEO_ID.fullmatch(video):
            raise SourceError("UnknownStreamEntry")
        ids.append(video)
        card = completed_card(row)
        if card:
            cards[video] = card
    if not ids:
        raise SourceError("EmptyLiveTab")
    return list(dict.fromkeys(ids)), any("continuationItemRenderer" in entry for entry in contents), cards


def feed():
    entries = publications(public_get(FEED_URL), CHANNEL)
    if not entries:
        raise SourceError("EmptyFeed")
    return entries


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise SourceError("MissingTimezone")
    return parsed


def data_api(endpoint, **query):
    response = requests.get(f"https://www.googleapis.com/youtube/v3/{endpoint}",
                            params=query, headers={"X-Goog-Api-Key": os.environ["YOUTUBE_API_KEY"]},
                            timeout=TIMEOUT, allow_redirects=False)
    response.raise_for_status()
    return response.json()


def api_broadcasts(now):
    channels = data_api("channels", part="contentDetails", id=CHANNEL)["items"]
    if len(channels) != 1 or channels[0]["id"] != CHANNEL:
        raise SourceError("UnverifiedApiChannel")
    playlist = channels[0]["contentDetails"]["relatedPlaylists"]["uploads"]
    page = data_api("playlistItems", part="contentDetails", playlistId=playlist, maxResults=50)
    ids = [item["contentDetails"]["videoId"] for item in page["items"]]
    if not ids or any(not VIDEO_ID.fullmatch(v) for v in ids):
        raise SourceError("MissingApiUploads")
    ended, missing = api_video_records(ids, now)
    return ended, bool(page.get("nextPageToken")), missing


def api_video_records(ids, now):
    videos = data_api("videos", part="snippet,status,liveStreamingDetails,contentDetails", id=",".join(ids))["items"]
    missing = set(ids) - {video['id'] for video in videos}
    ended = {}
    for video in videos:
        snippet = video["snippet"]
        if snippet.get("channelId") != CHANNEL or video['id'] not in ids:
            raise SourceError("UnverifiedApiVideo")
        if video["status"]["privacyStatus"] != "public":
            continue
        live = video.get("liveStreamingDetails")
        if not live or snippet.get("liveBroadcastContent") in ("live", "upcoming"):
            continue
        if not live.get("actualEndTime") or not live.get("actualStartTime"):
            missing.add(video['id'])
            continue
        length = video["contentDetails"].get("duration", "")
        match = re.fullmatch(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", length)
        seconds = sum(int(x or 0) * unit for x,unit in zip(match.groups(), (3600, 60, 1))) if match else 0
        ended[video['id']] = broadcast_record(video['id'], snippet['title'], live['actualStartTime'],
                                              live['actualEndTime'], snippet['publishedAt'], seconds, now)
    return ended, missing


def watch_record(video, now, live_tab):
    try:
        html = public_get(f"https://www.youtube.com/watch?v={video}&hl=en")
    except HTTPError as error:
        if error.code not in (403, 429) or not os.environ.get("YOUTUBE_API_KEY"):
            raise
        try:
            ended, missing = api_video_records([video], now)
        except requests.RequestException as api_error:
            print(json.dumps({"video": video, "apiDetailsFailure": type(api_error).__name__}), flush=True)
            raise error from api_error
        if missing:
            raise SourceError("UnverifiedApiVideo")
        return ended.get(video)
    try:
        p = assigned_json(html, "ytInitialPlayerResponse")
    except (SourceError, ValueError) as error:
        raise WatchMetadataUnavailable("MissingWatchPlayer") from error
    details = p.get("videoDetails", {})
    fmt = p.get("microformat", {}).get("playerMicroformatRenderer", {})
    if not details.get("videoId") or not details.get("channelId"):
        reason = str(p.get("playabilityStatus", {}).get("reason", "")).lower()
        if "private" in reason or "removed" in reason or "비공개" in reason:
            raise SourceError("VideoNotPubliclyPlayable")
        raise WatchMetadataUnavailable("MissingWatchIdentity")
    if details.get("videoId") != video or details.get("channelId") != CHANNEL:
        raise SourceError("UnverifiedWatchIdentity")
    live = fmt.get("liveBroadcastDetails", {})
    playable = p.get("playabilityStatus", {}).get("status")
    if live.get("isLiveNow") or details.get("isLive") or details.get("isUpcoming"):
        return None
    if not live.get("endTimestamp"):
        if live.get("startTimestamp") and timestamp(live["startTimestamp"]) > timestamp(now):
            return None
        if not live_tab and playable == "OK" and not live and not details.get("isLiveContent"):
            return None  # An ordinary upload in the channel's mixed Atom feed.
        raise WatchMetadataUnavailable("UnconfirmedBroadcastEnd")
    if playable != "OK":
        raise SourceError("VideoNotPubliclyPlayable")
    return broadcast_record(video, details.get("title"), live["startTimestamp"], live["endTimestamp"],
                            fmt.get("publishDate"), details.get("lengthSeconds"), now)


def broadcast_record(video, title, started, ended, published, duration, now):
    start = timestamp(started)
    end = timestamp(ended)
    if not title or end <= start or end > timestamp(now):
        raise SourceError("InvalidBroadcastMetadata")
    return {
        "id": video, "videoId": video, "sourceUrl": f"https://www.youtube.com/watch?v={video}",
        "title": title, "displayTitle": title, "date": start.astimezone(KST).date().isoformat(),
        "startedAt": started, "endedAt": ended, "dateBasis": "youtube-live-start",
        "publishedAt": published, "durationSeconds": int(duration or (end-start).total_seconds()),
        "collectedAt": now, "description": "", "summary": [], "summaryLabels": [], "topics": [],
        "keywords": [], "agendas": [], "segments": [], "transcriptStatus": "unavailable",
        "sourceNote": "공식 채널에서 종료를 확인했습니다. 한국어 자막 수집 대기 중입니다.",
    }


def korean_segments(api, video):
    try:
        return youtube_segments(api, video)
    except Exception as error:
        if not os.environ.get("SUPADATA_API_KEY"):
            raise
        print(json.dumps({"video": video, "directTranscriptError": type(error).__name__, "fallback": "supadata-native"}), flush=True)
    endpoint = "https://api.supadata.ai/v1/transcript"
    headers = {"x-api-key": os.environ["SUPADATA_API_KEY"]}
    response = requests.get(endpoint, headers=headers, timeout=TIMEOUT, allow_redirects=False, params={
        "url": f"https://www.youtube.com/watch?v={video}", "lang": "ko", "mode": "native", "text": "false",
    })
    if response.status_code == 202:
        job = response.json().get("jobId", "")
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", job):
            raise SourceError("InvalidCaptionJobId")
        for _ in range(4):
            time.sleep(2)
            response = requests.get(f"{endpoint}/{job}", headers=headers, timeout=TIMEOUT, allow_redirects=False)
            response.raise_for_status()
            if response.json().get("status") not in ("queued", "active", "processing"):
                break
    response.raise_for_status()
    result = response.json()
    if result.get("status") == "completed" and isinstance(result.get("result"), dict):
        result = result["result"]
    if result.get("lang") != "ko" or not isinstance(result.get("content"), list):
        raise SourceError("KoreanNativeCaptionsUnavailable")
    cues = result["content"]
    if any(c.get("lang", "ko") != "ko" for c in cues):
        raise SourceError("UnexpectedCaptionLanguage")
    return validated_segments((c['text'], c['offset']/1000, c['duration']/1000) for c in cues), "youtube-native"


def youtube_segments(api, video):
    track = api.list(video).find_transcript(["ko"])
    if track.language_code != "ko":
        raise SourceError("NotKorean")
    return validated_segments((c.text, c.start, c.duration) for c in track.fetch()), "youtube-auto" if track.is_generated else "youtube-manual"


def validated_segments(cues):
    segments = []
    for text, start, duration in cues:
        if not (math.isfinite(start) and math.isfinite(duration)) or start < 0 or duration < 0:
            raise SourceError("InvalidCueTime")
        if text.strip():
            segments.append({"start": int(start), "end": math.ceil(start + duration), "text": text})
    if not segments or not any(re.search(r"[가-힣]", s["text"]) for s in segments):
        raise SourceError("MissingKoreanCues")
    return segments


def probe(ids):
    all_ok = True
    with CaptionSession() as session:
        api = YouTubeTranscriptApi(http_client=session)
        for video in ids:
            if not VIDEO_ID.fullmatch(video):
                raise ValueError("Expected a YouTube video ID")
            try:
                cues, kind = korean_segments(api, video)
                result = {"video": video, "status": "ok", "track": kind, "cues": len(cues),
                          "firstStart": cues[0]["start"], "lastStart": cues[-1]["start"]}
            except Exception as error:
                result = {"video": video, "status": "unavailable", "reason": type(error).__name__}
                all_ok = False
            print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0 if all_ok else 2


def atomic_json(file, data):
    fd, temp = tempfile.mkstemp(dir=file.parent, prefix=".archive-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            f.write("\n")
        os.replace(temp, file)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def update(file):
    from enrich import enrich

    archive = json.loads(file.read_text("utf-8"))
    rows = archive["broadcasts"]
    if not isinstance(rows, list) or not rows or not archive.get("storageAvailable"):
        raise ValueError("Missing or invalid existing archive")
    known = {r["id"]: r for r in rows}
    if len(known) != len(rows) or any(not VIDEO_ID.fullmatch(k) or k != r.get("videoId") for k,r in known.items()):
        raise ValueError("Invalid archive IDs")
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    issues = []
    changed = set()
    discovered = []
    def note(where, error):
        reason = str(error) if isinstance(error, SourceError) else type(error).__name__ if isinstance(error, Exception) else error
        print(json.dumps({"source": where, "reason": reason}), flush=True)
        issues.append(where)

    from_live_tab = True
    continuation = False
    api_records = None
    cards = {}
    feed_entries = None
    try:
        ids, continuation, cards = streams()
    except Exception as error:
        print(json.dumps({"source": "streams", "reason": type(error).__name__}), flush=True)
        from_live_tab = False
        if os.environ.get("YOUTUBE_API_KEY"):
            try:
                api_records, continuation, missing = api_broadcasts(now)
                ids = list(api_records)
                if missing:
                    note("videos-api", "UnresolvedUploads")
            except Exception as api_error:
                note("youtube-api", api_error)
        if api_records is None:
            note("streams", "LiveTabUnavailable")
            try:
                feed_entries = feed()
                ids = list(feed_entries)
            except Exception as feed_error:
                note("feed", feed_error)
                ids = []

    # An upload feed has a short mixed history; a successful fallback cannot prove
    # an absence of new completed broadcasts across the entire live-stream list.
    coverage_since = archive.get("channelCoverageAt") or (archive.get("latestCheck") or {}).get("created_at") or ""
    if coverage_since and "channelCoverageAt" not in archive:
        archive["channelCoverageAt"] = coverage_since
    if continuation and not any(
        video in known and known[video].get("startedAt") and coverage_since
        and timestamp(known[video]["startedAt"]) <= timestamp(coverage_since)
        for video in ids
    ):
        note("streams", "NoOverlapWithLastCoveredPeriod")

    candidates = [video for video in ids if video not in known]
    if len(candidates) > MAX_NEW:
        note("streams", "AdditionalVideosAwaitVerification")
    for video in candidates[:MAX_NEW]:
        try:
            try:
                record = api_records[video] if api_records is not None else watch_record(video, now, from_live_tab)
            except (HTTPError, WatchMetadataUnavailable) as error:
                if video not in cards or (isinstance(error, HTTPError) and error.code not in (403, 429)):
                    raise
                if feed_entries is None:
                    feed_entries = {}
                    feed_entries = feed()
                record = listed_record(video, cards[video], feed_entries, now)
                if not record:
                    raise SourceError("MissingOfficialPublication")
        except Exception as error:
            note(video, error)
            continue
        if record:
            rows.append(record)
            known[video] = record
            discovered.append(record)
            changed.add(video)
    if not issues:
        archive["channelCoverageAt"] = now

    previous_pending = sorted((r for r in rows if r["id"] not in changed and
                               (not r.get("segments") or r.get("summaryStatus") == "pending"
                                or r.get("dateBasis") == "youtube-published-pending-start")),
                              key=lambda r: (r.get("lastAttemptAt", ""), r["id"]))
    with CaptionSession() as session:
        api = YouTubeTranscriptApi(http_client=session)
        for row in discovered + previous_pending[:MAX_RETRIES]:
            video = row["id"]
            row["lastAttemptAt"] = now
            provisional_date = row.get("dateBasis") == "youtube-published-pending-start"
            if provisional_date and video not in changed:
                try:
                    exact = (api_records or {}).get(video) or watch_record(video, now, True)
                    if exact:
                        for field in ("date", "startedAt", "endedAt", "dateBasis", "durationSeconds"):
                            row[field] = exact[field]
                        row["sourceNote"] = row.get("sourceNote", "").replace(DATE_NOTE, "").strip()
                        provisional_date = False
                        changed.add(video)
                except Exception as error:
                    note(video, error)
            if row.get("segments") and row.get("summaryStatus") != "pending":
                continue
            date_note = " " + DATE_NOTE if provisional_date else ""
            if not row.get("segments"):
                try:
                    segments, kind = korean_segments(api, video)
                except Exception as error:
                    note(video, error)
                    row["sourceNote"] = "한국어 자막을 확보하지 못했습니다. 다음 확인 때 다시 시도합니다." + date_note
                    continue
                row.update(segments=segments, transcriptStatus=kind, summaryStatus="pending")
                origin = "Supadata로 확보한 YouTube 기존" if kind == "youtube-native" else "공식 YouTube"
                row["sourceNote"] = f"{origin} 한국어 자막 {len(segments)}개 구간을 수록했습니다." + date_note
                changed.add(video)
            try:
                enrichment = enrich(dict(row))
                if not isinstance(enrichment, dict) or not enrichment.get("summary"):
                    raise SourceError("SummaryUnavailable")
                for field in ("displayTitle", "description", "summary", "summaryLabels", "keywords", "topics", "agendas",
                              "summaryMethod", "sourceNote"):
                    if field in enrichment:
                        row[field] = enrichment[field]
                row["summaryStatus"] = enrichment.get("summaryStatus", "complete")
                if row["summaryStatus"] == "pending":
                    note(video, "SummaryPending")
                    continue
                changed.add(video)
            except Exception as error:
                note(video, error)
                row["summaryStatus"] = "pending"

    pending = sum(not r.get("segments") or r.get("summaryStatus") == "pending" for r in rows)
    pending_dates = sum(r.get("dateBasis") == "youtube-published-pending-start" for r in rows)
    if not ids and api_records is None and not changed:
        status = "failed"
    elif issues or pending or pending_dates:
        status = "partial"
    else:
        status = "success"
    message = {
        "failed": "공식 채널 조회에 실패했습니다. 새 방송 유무를 확인하지 못했습니다.",
        "partial": "일부 방송의 종료 확인·자막 수집 또는 정리가 완료되지 않았습니다.",
        "success": "새로 확인된 공개 종료 방송이 없습니다.",
    }[status]
    if changed:
        message = f"방송 {len(changed)}편의 자료를 반영했습니다." + (" " + message if status != "success" else "")
    if pending:
        message += f" 자막 또는 정리 대기 {pending}편."
    if pending_dates:
        message += f" 방송 시작시각 확인 대기 {pending_dates}편."
    run = {"created_at": now, "status": status, "message": message, "record_count": len(changed)}
    archive["latestCheck"] = run
    archive["runs"] = [run, *archive.get("runs", [])][:45]
    archive["broadcasts"] = sorted(rows, key=lambda r: (r["date"],r.get("startedAt") or r.get("publishedAt") or ""), reverse=True)
    if changed:
        archive["lastReflectedAt"] = now
    atomic_json(file, archive)
    print(json.dumps(run, ensure_ascii=False), flush=True)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "data/archive.json")
    parser.add_argument("--probe", nargs="+", metavar="VIDEO_ID")
    args = parser.parse_args()
    return probe(args.probe) if args.probe else update(args.archive)


if __name__ == "__main__":
    sys.exit(main())
