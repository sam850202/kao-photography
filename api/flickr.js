const USER_ID = "161644745@N07";
const CATEGORIES = {
  event: ["藝文與賽事紀實 | Arts, Culture & Sporting Events","展演/座談","婚禮與宴會紀實 | Weddings & Banquets","婚禮/宴會","2026 臺灣同志遊行","2022 同志大遊行","2021 世界音樂節","2021 新竹生活節","2020野柳淨港","2019 第二十一屆台北電影節","2018 第二十屆台北電影節","展演","全球華語AV成人大賞"],
  portrait: ["人像/形象照 portrait","火熱巨棒","Mei-Fei","DUKE","Yuxuan","Fancy","Chieh-Hui","Andy","Hsiu"],
  commercial: ["商業形象照 | Commercial","還路於民募資"],
  food: ["食物攝影 / Food"],
  travel: ["2026 | 華沙Warsaw","2026 | 克拉科夫 Kraków","2025 | 瀨戶內海藝術祭 Seto Naikai","2025 | 菲律賓 Philippines","2025 | 華沙Ｗarsaw","2025 | 巴黎 Paris","2025 | 布魯塞爾 Brussel","2025 | 帛琉Palau","2024 | 名古屋NAGOYA","2024 | 飛驒高山 HIDA TAKAYAMA","2024 | 大阪Osaka","2023 | 沖繩OKINAWA","2019 | 九州 KYUSHU","2019 | 東北 TOUHOKU","2018 | 京阪奈 KANSAI"]
};
const normalize = value => String(value || "").normalize("NFKC").replace(/[\s|｜]/g,"").toLowerCase();
async function flickr(method, params) {
  const url = new URL("https://www.flickr.com/services/rest/");
  url.search = new URLSearchParams({ method, api_key: process.env.FLICKR_API_KEY, format: "json", nojsoncallback: "1", ...params });
  const response = await fetch(url, { headers: { "User-Agent": "KaoPhotographyPortfolio/1.0" } });
  if (!response.ok) throw new Error("Flickr returned HTTP " + response.status);
  const data = await response.json();
  if (data.stat !== "ok") throw new Error(data.message || "Flickr API error");
  return data;
}
async function getFeaturedPhotoSource(photoId) {
  let apiError = null;
  try {
    const data = await flickr("flickr.photos.getSizes", { photo_id: photoId });
    const sizes = data.sizes && data.sizes.size || [];
    const preferred = ["Large 2048", "Large 1600", "Large", "Medium 800", "Medium 640"];
    const selected = preferred.map(label => sizes.find(size => size.label === label)).find(Boolean) || sizes[sizes.length - 1];
    if (selected && selected.source) return selected.source;
  } catch (error) {
    apiError = error;
  }

  // Public photo-page metadata is a fallback if Flickr's getSizes endpoint fails.
  const page = await fetch("https://www.flickr.com/photos/" + USER_ID + "/" + photoId + "/", {
    headers: { "User-Agent": "KaoPhotographyPortfolio/1.0" }
  });
  if (page.ok) {
    const html = await page.text();
    const tags = html.match(/<meta\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const property = (tag.match(/(?:property|name)=["']([^"']+)["']/i) || [])[1] || "";
      if (!["og:image", "twitter:image"].includes(property.toLowerCase())) continue;
      const source = (tag.match(/content=["']([^"']+)["']/i) || [])[1];
      if (source) return source.replace(/&amp;/g, "&");
    }
  }
  throw apiError || new Error("找不到這張 Flickr 照片的可用圖片來源。");
}
async function getAlbums() {
  const data = await flickr("flickr.photosets.getList", {
    user_id: USER_ID, per_page: "500", page: "1", primary_photo_extras: "url_m,url_z,url_c,url_l,url_o,width_m,height_m"
  });
  const albums = (data.photosets && data.photosets.photoset || []).map(set => ({
    id: String(set.id), title: set.title && (set.title._content || set.title) || "Untitled album",
    count: Number(set.photos || 0),
    primaryPhotoId: String(set.primary || ""),
    cover: set.primary_photo_extras && (set.primary_photo_extras.url_z || set.primary_photo_extras.url_m || set.primary_photo_extras.url_o) || null
  }));

  // Refresh the wedding/banquet album cover from its current Flickr primary photo.
  // This prevents the portfolio thumbnail from remaining tied to an older cover URL.
  const weddingAlbum = albums.find(album => {
    const title = normalize(album.title);
    return title === normalize("婚禮/宴會") || title === normalize("婚禮與宴會紀實 | Weddings & Banquets");
  });
  if (weddingAlbum) {
    try {
      const info = await flickr("flickr.photosets.getInfo", { photoset_id: weddingAlbum.id });
      const primaryPhotoId = String(info.photoset && info.photoset.primary || weddingAlbum.primaryPhotoId || "");
      if (primaryPhotoId) {
        const sizes = await flickr("flickr.photos.getSizes", { photo_id: primaryPhotoId });
        const available = sizes.sizes && sizes.sizes.size || [];
        const preferred = ["Medium 800", "Medium 640", "Medium", "Large"];
        const currentCover = preferred.map(label => available.find(size => size.label === label)).find(Boolean) || available[available.length - 1];
        if (currentCover && currentCover.source) weddingAlbum.cover = currentCover.source;
      }
    } catch (error) {
      // Keep the primary_photo_extras cover from getList if the refresh call fails.
    }
  }
  return albums;
}
module.exports = async function handler(req, res) {
  const isFeaturedWorks = req.query.featured_works === "1";
  const isRandomAlbum = Boolean(req.query.photoset_id);
  const isFeaturedPhoto = Boolean(req.query.featured_photo_id);
  const isCategoryList = !isFeaturedWorks && !isRandomAlbum && !isFeaturedPhoto;
  // Cache stable API responses at the CDN; keep randomized album windows uncached.
  const cachePolicy = isFeaturedWorks
    ? "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0"
    : isCategoryList
      ? "public, max-age=0, s-maxage=60, stale-while-revalidate=300"
      : isFeaturedPhoto
        ? "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
        : "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0";
  res.setHeader("Cache-Control", cachePolicy);
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (!process.env.FLICKR_API_KEY) return res.status(503).json({ error: "網站尚未設定 Flickr API Key。請在 Vercel 環境變數加入 FLICKR_API_KEY。" });
  try {
    if (req.query.og_image === "1") {
      const photoId = "50323029916";
      const data = await flickr("flickr.photos.getSizes", { photo_id: photoId });
      const sizes = data.sizes && data.sizes.size || [];
      const preferred = ["Large 2048", "Large 1600", "Large", "Medium 800", "Medium 640"];
      const selected = preferred.map(label => sizes.find(size => size.label === label)).find(Boolean) || sizes[sizes.length - 1];
      if (!selected || !selected.source) return res.status(404).json({ error: "找不到社群分享預覽照片。" });
      res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
      res.setHeader("Location", selected.source);
      return res.status(302).end();
    }
    if (req.query.featured_photo_id) {
      const photoId = String(req.query.featured_photo_id);
      if (!/^\d+$/.test(photoId)) return res.status(400).json({ error: "無效的 Flickr 照片編號。" });
      const source = await getFeaturedPhotoSource(photoId);
      if (req.query.redirect === "1") {
        res.setHeader("Location", source);
        return res.status(302).end();
      }
      return res.status(200).json({ photo: { url: source, page: "https://www.flickr.com/photos/" + USER_ID + "/" + photoId } });
    }
    if (isFeaturedWorks) {
      const allAlbums = await getAlbums();
      const picks = [];
      const excludedIds = new Set(String(req.query.exclude_ids || "").split(",").filter(Boolean));
      const seenIds = new Set(excludedIds);
      const labels = { event: "Event 活動紀錄", portrait: "Portrait 人像攝影", commercial: "Commercial 商業形象", food: "Food 食物攝影", travel: "Travel 旅遊攝影" };
      for (const [category, titles] of Object.entries(CATEGORIES)) {
        const wanted = titles.map(normalize);
        const candidates = allAlbums
          .filter(album => wanted.includes(normalize(album.title)) && album.count > 0)
          .sort(() => Math.random() - 0.5);
        let categoryCount = 0;
        const perPage = 9;
        // Try several distinct random pages/albums so a repeated random draw
        // does not prevent the next batch from finding unseen photos.
        for (const album of candidates) {
          if (categoryCount >= 9) break;
          const totalPages = Math.max(1, Math.ceil(album.count / perPage));
          const pagePool = Array.from({ length: totalPages }, (_, index) => index + 1)
            .sort(() => Math.random() - 0.5)
            .slice(0, Math.min(4, totalPages));
          for (const page of pagePool) {
            if (categoryCount >= 9) break;
            const data = await flickr("flickr.photosets.getPhotos", {
              user_id: USER_ID, photoset_id: album.id, per_page: String(perPage), page: String(page),
              extras: "url_m,url_z,url_o,width_m,height_m"
            });
            const photos = data.photoset && data.photoset.photo || [];
            for (const photo of photos) {
              if (!photo || seenIds.has(String(photo.id))) continue;
              const image = photo.url_m || photo.url_z || photo.url_o || null;
              if (!image) continue;
              seenIds.add(String(photo.id));
              picks.push({
                id: String(photo.id), title: photo.title || album.title,
                category, category_label: labels[category] || category,
                album: album.title,
                image,
                image_srcset: [
                  photo.url_m && photo.url_m + " 500w",
                  photo.url_z && photo.url_z + " 640w",
                  photo.url_c && photo.url_c + " 800w",
                  photo.url_l && photo.url_l + " 1024w"
                ].filter(Boolean).join(", "),
                aspect_ratio: Number(photo.width_m) > 0 && Number(photo.height_m) > 0 ? Number(photo.width_m) / Number(photo.height_m) : 1.5,
                page: "https://www.flickr.com/photos/" + USER_ID + "/" + photo.id
              });
              categoryCount++;
              if (categoryCount >= 9) break;
            }
          }
        }
      }
      return res.status(200).json({ works: picks });
    }
    const albums = await getAlbums();
    if (req.query.photoset_id) {
      const selected = albums.find(a => a.id === String(req.query.photoset_id));
      if (!selected) return res.status(404).json({ error: "找不到這個公開相簿。" });
      const fetchSize = 500;
      const totalPages = Math.max(1, Math.ceil(selected.count / fetchSize));
      const requestedPage = Number.parseInt(req.query.page, 10);
      const page = Number.isFinite(requestedPage)
        ? Math.min(totalPages, Math.max(1, requestedPage))
        : Math.floor(Math.random() * totalPages) + 1;
      const data = await flickr("flickr.photosets.getPhotos", {
        user_id: USER_ID, photoset_id: selected.id, per_page: String(fetchSize), page: String(page),
        extras: "url_m,url_z,url_c,url_l,description,date_taken,owner_name"
      });
      const allPhotos = (data.photoset && data.photoset.photo || []).map(photo => ({
        id: String(photo.id), title: photo.title || "", medium: photo.url_m || photo.url_z || photo.url_c || photo.url_l || null,
        large: photo.url_l || photo.url_c || photo.url_z || photo.url_m || null,
        srcset: [
          photo.url_m && photo.url_m + " 500w",
          photo.url_z && photo.url_z + " 640w",
          photo.url_c && photo.url_c + " 800w",
          photo.url_l && photo.url_l + " 1024w"
        ].filter(Boolean).join(", "),
        page: "https://www.flickr.com/photos/" + USER_ID + "/" + photo.id,
        taken: photo.datetaken || null
      })).filter(photo => photo.medium);
      const windowSize = Math.min(30, allPhotos.length);
      const excludedIds = new Set(String(req.query.exclude_ids || "").split(",").filter(Boolean));
      const freshPhotos = allPhotos.filter(photo => !excludedIds.has(photo.id));
      const pool = freshPhotos.length >= windowSize ? freshPhotos : allPhotos;
      const shuffled = [...pool];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const photos = shuffled.slice(0, windowSize);
      return res.status(200).json({ album: selected, page, totalPages, photos });
    }
    const category = String(req.query.category || "event");
    if (!Object.prototype.hasOwnProperty.call(CATEGORIES, category)) return res.status(400).json({ error: "未知的作品分類。" });
    const wanted = CATEGORIES[category].map(normalize);
    const order = new Map(wanted.map((title, index) => [title, index]));
    const matched = albums
      .filter(album => order.has(normalize(album.title)))
      .sort((a, b) => order.get(normalize(a.title)) - order.get(normalize(b.title)));
    return res.status(200).json({ category, albums: matched });
  } catch (error) {
    return res.status(502).json({ error: "Flickr 讀取失敗：" + error.message });
  }
};