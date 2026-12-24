// ── Cafhop Google Places Integration (Client-Side) ───────
// Uses the official Google Maps JavaScript API (Places Library) so it runs
// cleanly in static sites (localhost & GitHub Pages) with zero CORS issues.
// Your API key is read from config.local.js (gitignored) OR browser localStorage.

const GOOGLE_KEY_STORAGE = "cafhop_google_api_key_v1";

const GooglePlacesService = (() => {
  let loadPromise = null;
  let loadedKey = null;
  let proxyConfigured = false;
  let proxyChecked = false;

  async function checkProxyStatus() {
    if (proxyChecked) return proxyConfigured;
    proxyChecked = true;
    try {
      const res = await fetch("/api/cafes?status=1");
      if (!res.ok) return false;
      const data = await res.json();
      proxyConfigured = Boolean(data && data.configured);
      return proxyConfigured;
    } catch {
      proxyConfigured = false;
      return false;
    }
  }

  function isProxyActive() {
    return proxyConfigured;
  }

  function getApiKey() {
    const browserKey = window.CAFHOP_CONFIG && window.CAFHOP_CONFIG.GOOGLE_MAPS_BROWSER_API_KEY
      ? String(window.CAFHOP_CONFIG.GOOGLE_MAPS_BROWSER_API_KEY).trim()
      : "";
    if (browserKey) return browserKey;

    const configKey = window.CAFHOP_CONFIG && window.CAFHOP_CONFIG.GOOGLE_MAPS_API_KEY
      ? String(window.CAFHOP_CONFIG.GOOGLE_MAPS_API_KEY).trim()
      : "";
    if (configKey) return configKey;

    try {
      return (localStorage.getItem(GOOGLE_KEY_STORAGE) || "").trim();
    } catch {
      return "";
    }
  }

  function hasApiKey() {
    return proxyConfigured || Boolean(getApiKey());
  }

  function setApiKey(key) {
    const clean = String(key || "").trim();
    try {
      if (clean) {
        localStorage.setItem(GOOGLE_KEY_STORAGE, clean);
      } else {
        localStorage.removeItem(GOOGLE_KEY_STORAGE);
      }
    } catch {
      // Ignore storage errors
    }
    if (clean !== loadedKey) {
      loadPromise = null;
      loadedKey = null;
    }
  }

  function clearApiKey() {
    setApiKey("");
  }

  function loadGoogleMapsSdk() {
    const key = getApiKey();
    if (!key) {
      return Promise.reject(new Error("No Places API key configured."));
    }

    if (window.google && window.google.maps && window.google.maps.places && loadedKey === key) {
      return Promise.resolve(window.google.maps);
    }

    if (loadPromise && loadedKey === key) {
      return loadPromise;
    }

    loadedKey = key;
    loadPromise = new Promise((resolve, reject) => {
      // Remove any previously injected Google Maps script for a different key
      const oldScript = document.getElementById("cafhop-google-maps-sdk");
      if (oldScript) oldScript.remove();

      const script = document.createElement("script");
      script.id = "cafhop-google-maps-sdk";
      script.async = true;
      script.defer = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
        key
      )}&libraries=places&v=weekly`;

      script.onload = () => {
        if (window.google && window.google.maps && window.google.maps.places) {
          resolve(window.google.maps);
        } else {
          reject(new Error("Places library failed to initialize."));
        }
      };

      script.onerror = () => {
        loadPromise = null;
        loadedKey = null;
        reject(
          new Error(
            "Failed to load live cafe search. Check your API key, billing status, and enabled APIs."
          )
        );
      };

      document.head.appendChild(script);
    });

    return loadPromise;
  }

  // Build a smart search query from the user's 5 quiz answers
  function buildQuizQuery(answers) {
    const cityName = getCityName(answers.city);
    const specialty = {
      coffee: "coffee",
      tea: "tea and chai",
      bakery: "bakery and desserts",
      brunch: "brunch and meals",
    }[answers.specialty] || "cafes";
    return `${specialty} cafes in ${cityName}, India`;
  }

  function mapPriceLevel(priceLevel) {
    // Handles both Places API (New) string enums and legacy numeric levels
    if (priceLevel === "PRICE_LEVEL_INEXPENSIVE" || priceLevel === 0 || priceLevel === 1) {
      return { budget: "budget", priceLabel: "₹ · Budget-friendly" };
    }
    if (priceLevel === "PRICE_LEVEL_MODERATE" || priceLevel === 2) {
      return { budget: "mid", priceLabel: "₹₹ · Moderate" };
    }
    if (
      priceLevel === "PRICE_LEVEL_EXPENSIVE" ||
      priceLevel === "PRICE_LEVEL_VERY_EXPENSIVE" ||
      priceLevel === 3 ||
      priceLevel === 4
    ) {
      return { budget: "premium", priceLabel: "₹₹₹ · Upscale" };
    }
    return { budget: "unknown", priceLabel: "Price not listed" };
  }

  function inferTagsFromText(text, fallback = []) {
    const t = String(text || "").toLowerCase();
    const vibes = new Set(fallback);
    if (/(wifi|wi-fi|laptop|work|study|outlet|plug|remote)/.test(t)) vibes.add("work");
    if (/(aesthetic|instagram|photogenic|decor|interior|vibe|pretty)/.test(t)) vibes.add("aesthetic");
    if (/(friends|group|hangout|lively|fun|adda|chatter)/.test(t)) vibes.add("hangout");
    if (/(cozy|date|romantic|intimate|quiet|warm)/.test(t)) vibes.add("date");

    const specialties = new Set();
    if (/(coffee|espresso|latte|brew|roast|cappuccino|americano)/.test(t)) specialties.add("coffee");
    if (/(tea|chai|matcha|infusion)/.test(t)) specialties.add("tea");
    if (/(bakery|croissant|cake|dessert|pastry|brownie|cookie|pie|bake)/.test(t)) specialties.add("bakery");
    if (/(brunch|breakfast|pizza|pasta|sandwich|toast|food|meal|pancake)/.test(t)) specialties.add("brunch");

    const seatings = new Set();
    if (/(rooftop|terrace|sky|view)/.test(t)) seatings.add("rooftop");
    if (/(garden|outdoor|courtyard|patio|lawn|open air|open-air)/.test(t)) seatings.add("outdoor");
    if (/(indoor|ac|air condition|inside|calm)/.test(t)) seatings.add("indoor");

    return {
      vibes: Array.from(vibes),
      specialties: Array.from(specialties),
      seatings: Array.from(seatings),
    };
  }

  function normalizeNewPlace(place, cityId, cityName) {
    const reviews = Array.isArray(place.reviews) ? place.reviews : [];
    const combinedText = [
      place.displayName || "",
      place.editorialSummary || "",
      ...reviews.map((r) => r.text || ""),
    ].join(" ");

    const inferred = inferTagsFromText(combinedText);
    const { budget, priceLabel } = mapPriceLevel(place.priceLevel);
    const address = place.formattedAddress || cityName;
    const neighborhood = address.split(",").slice(0, 2).join(", ");

    const photos = Array.isArray(place.photos) && place.photos.length
      ? place.photos.slice(0, 6).map((p) => {
          try {
            return p.getURI({ maxWidth: 1000 });
          } catch {
            return FALLBACK_IMAGE;
          }
        })
      : [FALLBACK_IMAGE];

    const summaryText = place.editorialSummary
      ? String(place.editorialSummary)
      : reviews[0] && reviews[0].text
        ? `${reviews[0].text.slice(0, 150)}${reviews[0].text.length > 150 ? "..." : ""}`
        : `${place.displayName || "This cafe"} is in ${neighborhood}, ${cityName}. Check Maps for current hours, photos, and directions.`;

    const detailedParagraphs = [];
    if (place.editorialSummary) detailedParagraphs.push(place.editorialSummary);
    reviews.slice(0, 3).forEach((rev) => {
      if (rev && rev.text) {
        const author = rev.authorAttribution && rev.authorAttribution.displayName
          ? rev.authorAttribution.displayName
          : "Visitor";
        const stars = rev.rating ? ` (${rev.rating}★)` : "";
        detailedParagraphs.push(`“${rev.text.trim()}” — ${author}${stars}`);
      }
    });
    if (detailedParagraphs.length === 0) {
      detailedParagraphs.push("Written reviews are not available yet. Open Maps below to check live updates and photos.");
    }

    const weekdayHours =
      place.regularOpeningHours && Array.isArray(place.regularOpeningHours.weekdayDescriptions)
        ? place.regularOpeningHours.weekdayDescriptions[0] || "See Maps"
        : "See Maps";

    return {
      id: `g-${place.id}`,
      name: place.displayName || "Unnamed Cafe",
      city: cityId,
      cityName,
      neighborhood,
      address,
      rating: typeof place.rating === "number" ? place.rating : 4.2,
      userRatingCount: place.userRatingCount || 0,
      budget,
      priceLabel,
      vibes: inferred.vibes,
      specialties: inferred.specialties,
      seatings: inferred.seatings,
      wifi: inferred.vibes.includes("work"),
      plugPoints: inferred.vibes.includes("work"),
      timings: weekdayHours.replace(/^[A-Za-z]+:\s*/, ""),
      images: photos,
      briefReview: summaryText,
      detailedReview: detailedParagraphs,
      highlights: [
        ...(place.userRatingCount ? [`${place.userRatingCount.toLocaleString()} Visitor Reviews`] : []),
        ...inferred.specialties.slice(0, 2).map((s) => OPTION_LABELS.specialty[s]),
      ],
      mapsUrl: place.googleMapsURI || makeMapsUrl(place.displayName || "Cafe", neighborhood, cityName),
      googlePhotosUrl: makeGooglePhotosUrl(place.displayName || "Cafe", cityName),
      source: "google",
    };
  }

  function normalizeLegacyPlace(place, cityId, cityName) {
    const reviews = Array.isArray(place.reviews) ? place.reviews : [];
    const combinedText = [
      place.name || "",
      ...reviews.map((r) => r.text || ""),
    ].join(" ");
    const inferred = inferTagsFromText(combinedText);
    const { budget, priceLabel } = mapPriceLevel(place.price_level);

    const photos = Array.isArray(place.photos) && place.photos.length
      ? place.photos.slice(0, 6).map((p) => p.getUrl({ maxWidth: 1000 }))
      : [FALLBACK_IMAGE];

    const detailedParagraphs = reviews.slice(0, 3).map((r) => {
      const author = r.author_name || "Visitor";
      const stars = r.rating ? ` (${r.rating}★)` : "";
      return `“${(r.text || "").trim()}” — ${author}${stars}`;
    });
    if (detailedParagraphs.length === 0) {
      detailedParagraphs.push(`Listed in ${cityName}. Open Maps to view photos, live hours, and visitor reviews.`);
    }

    const address = place.formatted_address || place.vicinity || cityName;
    const neighborhood = address.split(",").slice(0, 2).join(", ");

    return {
      id: `g-${place.place_id}`,
      name: place.name || "Unnamed Cafe",
      city: cityId,
      cityName,
      neighborhood,
      address,
      rating: typeof place.rating === "number" ? place.rating : 4.2,
      userRatingCount: place.user_ratings_total || 0,
      budget,
      priceLabel,
      vibes: inferred.vibes,
      specialties: inferred.specialties,
      seatings: inferred.seatings,
      wifi: inferred.vibes.includes("work"),
      plugPoints: inferred.vibes.includes("work"),
      timings: place.opening_hours && place.opening_hours.isOpen
        ? place.opening_hours.isOpen() ? "Open now" : "Closed now"
        : "See Maps",
      images: photos,
      briefReview: reviews[0] && reviews[0].text
        ? `${reviews[0].text.slice(0, 150)}${reviews[0].text.length > 150 ? "..." : ""}`
        : `${place.name || "This cafe"} is in ${neighborhood}, ${cityName}. Check Maps for current hours, photos, and directions.`,
      detailedReview: detailedParagraphs,
      highlights: [
        ...(place.user_ratings_total ? [`${place.user_ratings_total.toLocaleString()} Visitor Reviews`] : []),
        ...inferred.specialties.slice(0, 2).map((s) => OPTION_LABELS.specialty[s]),
      ],
      mapsUrl: place.url || makeMapsUrl(place.name || "Cafe", neighborhood, cityName),
      googlePhotosUrl: makeGooglePhotosUrl(place.name || "Cafe", cityName),
      source: "google",
    };
  }

  async function searchCafes({ cityId, query, maxResults = 20, pageToken = null }) {
    const cityName = getCityName(cityId);
    const searchQuery = query || `best cafes in ${cityName}, India`;

    // 1. Prefer Vercel serverless proxy (keeps GOOGLE_MAPS_API_KEY hidden for all users!)
    if (proxyConfigured) {
      const params = new URLSearchParams({
        city: cityId,
        q: searchQuery,
        max: String(maxResults),
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }
      const res = await fetch(`/api/cafes?${params.toString()}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Live cafe search returned an error.");
      }
      const data = await res.json();
      const cafes = (data.cafes || []).map((cafe) => ({
        ...cafe,
        images: cafe.images || [],
      }));

      // Search results sometimes omit photo references. Use the website-restricted
      // browser key to request photos for the exact returned Place IDs.
      if (window.CAFHOP_CONFIG?.GOOGLE_MAPS_BROWSER_API_KEY) {
        try {
          const maps = await loadGoogleMapsSdk();
          const Place = maps.places && maps.places.Place;
          if (Place && typeof Place.prototype.fetchFields === "function") {
            await Promise.all(cafes.map(async (cafe) => {
              if (cafe.images.length) return;
              const placeId = String(cafe.id || "").replace(/^g-/, "");
              if (!placeId) return;
              try {
                const place = new Place({ id: placeId });
                await place.fetchFields({ fields: ["photos"] });
                cafe.images = (place.photos || [])
                  .slice(0, 6)
                  .map((photo) => photo.getURI({ maxWidth: 1000 }))
                  .filter(Boolean);
              } catch {
                // Keep this cafe even when its photo lookup fails.
              }
            }));
          }
        } catch {
          // The search results remain usable if the browser key is missing or restricted.
        }
      }

      cafes.forEach((cafe) => {
        if (!cafe.images.length) cafe.images = [FALLBACK_IMAGE];
      });
      return { cafes, nextPageToken: data.nextPageToken || null };
    }

    // 2. Fallback: optional browser-provided Maps JS API key
    const maps = await loadGoogleMapsSdk();

    // Prefer the modern Places API (New) class in Maps JS SDK
    if (maps.places.Place && typeof maps.places.Place.searchByText === "function") {
      const { places } = await maps.places.Place.searchByText({
        textQuery: searchQuery,
        includedType: "cafe",
        maxResultCount: Math.min(20, Math.max(1, maxResults)),
        fields: [
          "id",
          "displayName",
          "formattedAddress",
          "rating",
          "userRatingCount",
          "priceLevel",
          "photos",
          "reviews",
          "editorialSummary",
          "regularOpeningHours",
          "googleMapsURI",
        ],
      });

      return (places || []).map((place) => normalizeNewPlace(place, cityId, cityName));
    }

    // Fallback to legacy PlacesService.textSearch
    return new Promise((resolve, reject) => {
      const dummyDiv = document.createElement("div");
      const service = new maps.places.PlacesService(dummyDiv);
      service.textSearch(
        { query: searchQuery, type: "cafe" },
        (results, status) => {
          if (status === maps.places.PlacesServiceStatus.OK && results) {
            resolve(
              results
                .slice(0, maxResults)
                .map((place) => normalizeLegacyPlace(place, cityId, cityName))
            );
          } else if (status === maps.places.PlacesServiceStatus.ZERO_RESULTS) {
            resolve([]);
          } else {
            reject(new Error(`Live cafe search failed (${status}).`));
          }
        }
      );
    });
  }

  return {
    checkProxyStatus,
    isProxyActive,
    getApiKey,
    hasApiKey,
    setApiKey,
    clearApiKey,
    loadGoogleMapsSdk,
    buildQuizQuery,
    searchCafes,
  };
})();
