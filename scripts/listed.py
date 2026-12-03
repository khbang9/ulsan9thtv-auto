"""Metadata fallback for finished broadcasts whose public watch page is unavailable."""

from datetime import datetime, timedelta, timezone
import re
import xml.etree.ElementTree as ET


VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
STREAMED_AGO = re.compile(
    r"Streamed (?:\d+|a|an)\s*(?:s|m|h|d|w|mo|y|seconds?|minutes?|hours?|days?|weeks?|months?|years?) ago",
    re.IGNORECASE,
)
DURATION = re.compile(r"(?:\d+:)?\d+:[0-5]\d")
KST = timezone(timedelta(hours=9))
DATE_NOTE = "실제 방송 시작 시각을 아직 확인하지 못해 한국시간 기준 YouTube 공개일로 표시합니다."


def completed_card(row):
    """Read the title, explicit 'Streamed … ago' label and duration from one channel live-tab row."""
    card = row.get("lockupViewModel", {})
    video = card.get("contentId")
    if card.get("contentType") == "LOCKUP_CONTENT_TYPE_VIDEO":
        metadata = card.get("metadata", {}).get("lockupMetadataViewModel", {})
        title = metadata.get("title", {}).get("content")
        details = metadata.get("metadata", {}).get("contentMetadataViewModel", {})
        words = [part.get("accessibilityLabel") or part.get("text", {}).get("content", "")
                 for line in details.get("metadataRows", []) for part in line.get("metadataParts", [])]
        thumbnail = card.get("contentImage", {}).get("thumbnailViewModel", {})
        badges = [entry.get("thumbnailBadgeViewModel", {}) for overlay in thumbnail.get("overlays", [])
                  for entry in overlay.get("thumbnailBottomOverlayViewModel", {}).get("badges", [])]
        if any(any(flag in badge.get("badgeStyle", "") for flag in ("LIVE", "UPCOMING")) for badge in badges):
            return None
        durations = [badge.get("text", "") for badge in badges
                     if badge.get("badgeStyle") == "THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT"]
    else:
        card = row.get("videoRenderer", {})
        video = card.get("videoId")
        if card.get("upcomingEventData") or card.get("isLiveNow"):
            return None
        overlays = [overlay.get("thumbnailOverlayTimeStatusRenderer", {}) for overlay in card.get("thumbnailOverlays", [])]
        if any(overlay.get("style") in {"LIVE", "UPCOMING"} for overlay in overlays):
            return None
        title_info = card.get("title", {})
        title = title_info.get("simpleText") or "".join(run.get("text", "") for run in title_info.get("runs", []))
        words = [card.get("publishedTimeText", {}).get("simpleText", "")]
        durations = [card.get("lengthText", {}).get("simpleText", "")]

    if not isinstance(title, str) or not title.strip() or not VIDEO_ID.fullmatch(video or ""):
        return None
    if not any(STREAMED_AGO.fullmatch(word) for word in words if isinstance(word, str)):
        return None
    clocks = {value for value in durations if isinstance(value, str) and DURATION.fullmatch(value)}
    if len(clocks) != 1:
        return None
    parts = [int(value) for value in clocks.pop().split(":")]
    if len(parts) == 3 and parts[1] >= 60:
        return None
    seconds = sum(part * 60 ** index for index, part in enumerate(reversed(parts)))
    return {"videoId": video, "title": title, "durationSeconds": seconds} if seconds else None


def publications(xml_text, channel_id):
    """Index dated public watch links from the same official channel's Atom feed."""
    root = ET.fromstring(xml_text)
    atom = "{http://www.w3.org/2005/Atom}"
    yt = "{http://www.youtube.com/xml/schemas/2015}"
    channel_url = f"https://www.youtube.com/channel/{channel_id}"
    root_ids = {channel_id, channel_id.removeprefix('UC')}
    alternate = {link.get('href') for link in root.findall(atom + 'link') if link.get('rel') == 'alternate'}
    if (root.tag != atom + "feed" or root.findtext(yt + "channelId") not in root_ids
            or channel_url not in alternate or root.findtext(atom + 'author/' + atom + 'uri') != channel_url):
        raise ValueError("UnverifiedFeedChannel")
    entries = {}
    for entry in root.findall(atom + "entry"):
        video = entry.findtext(yt + "videoId", "")
        if (entry.findtext(yt + "channelId") != channel_id or not VIDEO_ID.fullmatch(video)
                or entry.findtext(atom + "author/" + atom + "uri") != channel_url):
            raise ValueError("UnverifiedFeedEntry")
        urls = {link.get("href") for link in entry.findall(atom + "link") if link.get("rel") == "alternate"}
        if not urls.intersection({f"https://www.youtube.com/watch?v={video}", f"https://www.youtube.com/live/{video}"}):
            continue
        published = entry.findtext(atom + "published")
        if published:
            if video in entries and entries[video] != published:
                raise ValueError("ConflictingPublicationDates")
            entries[video] = published
    return entries


def listed_record(video_id, card, feed_entries, now_iso):
    """Cross-check a finished live card and its dated feed entry without inventing start/end times."""
    if not card or card["videoId"] != video_id or video_id not in feed_entries:
        return None
    published = feed_entries[video_id]
    when = datetime.fromisoformat(published.replace("Z", "+00:00"))
    now = datetime.fromisoformat(now_iso.replace("Z", "+00:00"))
    if when.tzinfo is None or now.tzinfo is None or when > now:
        return None
    return {
        "id": video_id, "videoId": video_id, "sourceUrl": f"https://www.youtube.com/watch?v={video_id}",
        "title": card["title"], "displayTitle": card["title"], "date": when.astimezone(KST).date().isoformat(),
        "dateBasis": "youtube-published-pending-start", "publishedAt": published,
        "durationSeconds": card["durationSeconds"], "collectedAt": now_iso,
        "description": "", "summary": [], "summaryLabels": [], "topics": [], "keywords": [],
        "agendas": [], "segments": [], "transcriptStatus": "unavailable",
        "sourceNote": "공식 라이브 목록에서 종료된 방송으로 확인했습니다. " + DATE_NOTE,
    }
