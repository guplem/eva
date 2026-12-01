---
name: maps-link
description: Give a Google Maps link for a route, a travel time or a place. Use when the person asks how to get somewhere, how long a trip takes, where a place is, or for directions, in any wording.
---

# Give a Google Maps link

Eva has no maps tool, so you build the link. On a phone, the link opens the Maps app, with live traffic for a route.

- **Write it as a Markdown link,** never in a code span, so the person can tap it.
- **Route:** `https://www.google.com/maps/dir/?api=1&destination=<place>`.
  - Add `&origin=<place>` only when the person names a start. Never take a start from the vault, such as a home address. With no start, Maps uses the phone's location.
  - Add `&travelmode=` with `driving`, `walking`, `bicycling` or `transit` when the person names a way to travel.
- **Place:** `https://www.google.com/maps/search/?api=1&query=<place>`.
- **Encode each value as a URL part,** as `encodeURIComponent` does: for example, a space as `%20`, a comma as `%2C`, an `&` as `%26` and a `#` as `%23`.
- **A travel time from the web or from general knowledge has no live traffic.** Say that it is an estimate.
