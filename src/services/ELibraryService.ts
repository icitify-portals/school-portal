export type ELibrarySource =
    | "openalex"
    | "arxiv"
    | "doaj"
    | "openlibrary"
    | "crossref"
    | "gutendex"
    | "core"
    | "semantic_scholar"
    | "google_books"
    | "serpapi"
    | "local_book"
    | "local_digital";

export type ELibraryResourceType = "journal" | "preprint" | "book" | "local";

export interface ELibraryResource {
    id: string;
    source: ELibrarySource;
    sourceLabel: string;
    type: ELibraryResourceType;
    title: string;
    authors: string;
    year: number | null;
    abstract: string | null;
    publisher: string | null;
    doi: string | null;
    pdfUrl: string | null;
    externalUrl: string | null;
    coverUrl: string | null;
    citationCount: number | null;
    isOpenAccess: boolean;
    subjects: string[];
    tldr?: string | null;
}

export interface ELibrarySearchParams {
    query: string;
    type?: "all" | ELibraryResourceType;
    source?: "all" | ELibrarySource;
    openAccessOnly?: boolean;
    yearFrom?: number | null;
    sortBy?: "relevance" | "citations" | "newest";
    limitPerSource?: number;
}

export interface ELibraryProviderConfig {
    enabledProviders: Record<string, boolean>;
    apiKeys: {
        core?: string;
        semanticScholar?: string;
        googleBooks?: string;
        serpApi?: string;
    };
}

export interface ELibrarySearchResponse {
    results: ELibraryResource[];
    providerStats: {
        source: ELibrarySource;
        label: string;
        count: number;
        status: "ok" | "error" | "disabled";
        latencyMs: number;
    }[];
    totalCount: number;
    cached: boolean;
}

const POLITE_EMAIL = "library@fssibadan.edu.ng";
const USER_AGENT = `FSS-Ibadan-ELibrary/1.0 (mailto:${POLITE_EMAIL})`;
const PROVIDER_TIMEOUT_MS = 7500;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

const searchCache = new Map<string, { expiresAt: number; payload: ELibrarySearchResponse }>();

function getCached(key: string): ELibrarySearchResponse | null {
    const entry = searchCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        searchCache.delete(key);
        return null;
    }
    return { ...entry.payload, cached: true };
}

function setCached(key: string, payload: ELibrarySearchResponse) {
    if (searchCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = searchCache.keys().next().value;
        if (firstKey) searchCache.delete(firstKey);
    }
    searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

function reconstructOpenAlexAbstract(invertedIndex: Record<string, number[]> | null | undefined): string | null {
    if (!invertedIndex || typeof invertedIndex !== "object") return null;
    const words: string[] = [];
    for (const [word, positions] of Object.entries(invertedIndex)) {
        for (const pos of positions) {
            words[pos] = word;
        }
    }
    const text = words.filter(Boolean).join(" ").trim();
    return text.length > 0 ? text.slice(0, 1200) : null;
}

function stripXmlAndHtml(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const cleaned = raw
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned.length > 0 ? cleaned.slice(0, 1200) : null;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = PROVIDER_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...init,
            signal: controller.signal,
            headers: {
                "User-Agent": USER_AGENT,
                ...(init.headers || {}),
            },
        });
    } finally {
        clearTimeout(timer);
    }
}

// 1. OpenAlex (Free, Zero-Key, 250M+ Scholarly Works)
async function searchOpenAlex(query: string, limit: number, openAccessOnly?: boolean, yearFrom?: number | null): Promise<ELibraryResource[]> {
    const filters: string[] = [];
    if (openAccessOnly) filters.push("is_oa:true");
    if (yearFrom) filters.push(`from_publication_date:${yearFrom}-01-01`);

    const params = new URLSearchParams({
        search: query,
        "per-page": String(limit),
        mailto: POLITE_EMAIL,
    });
    if (filters.length > 0) params.set("filter", filters.join(","));

    const res = await fetchWithTimeout(`https://api.openalex.org/works?${params.toString()}`);
    if (!res.ok) throw new Error(`OpenAlex HTTP ${res.status}`);
    const data = await res.json();

    return (data.results || []).map((w: any): ELibraryResource => {
        const authors = (w.authorships || [])
            .map((a: any) => a?.author?.display_name)
            .filter(Boolean)
            .slice(0, 6)
            .join(", ");
        const pdfUrl =
            w.best_oa_location?.pdf_url ||
            w.primary_location?.pdf_url ||
            (w.open_access?.oa_url?.endsWith(".pdf") ? w.open_access.oa_url : null) ||
            null;
        const externalUrl =
            w.open_access?.oa_url ||
            w.primary_location?.landing_page_url ||
            w.doi ||
            w.id ||
            null;
        const doi = w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, "") : null;

        return {
            id: `openalex:${String(w.id || "").split("/").pop() || Math.random()}`,
            source: "openalex",
            sourceLabel: "OpenAlex",
            type: w.type === "book" || w.type === "monograph" ? "book" : "journal",
            title: w.display_name || w.title || "Untitled Work",
            authors: authors || "Unknown Author",
            year: w.publication_year ? Number(w.publication_year) : null,
            abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index),
            publisher: w.primary_location?.source?.display_name || w.host_venue?.display_name || null,
            doi,
            pdfUrl,
            externalUrl,
            coverUrl: null,
            citationCount: typeof w.cited_by_count === "number" ? w.cited_by_count : null,
            isOpenAccess: Boolean(w.open_access?.is_oa || pdfUrl),
            subjects: (w.concepts || []).slice(0, 4).map((c: any) => c.display_name).filter(Boolean),
        };
    });
}

// 2. arXiv (Free, Zero-Key, 2.4M+ STEM & Statistics Preprints with Direct PDFs)
async function searchArxiv(query: string, limit: number): Promise<ELibraryResource[]> {
    const params = new URLSearchParams({
        search_query: `all:${query}`,
        start: "0",
        max_results: String(limit),
        sortBy: "relevance",
        sortOrder: "descending",
    });

    const res = await fetchWithTimeout(`https://export.arxiv.org/api/query?${params.toString()}`);
    if (!res.ok) throw new Error(`arXiv HTTP ${res.status}`);
    const xml = await res.text();

    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    return entries.map((entry): ELibraryResource => {
        const idRaw = (entry.match(/<id>([\s\S]*?)<\/id>/) || [])[1]?.trim() || "";
        const arxivId = idRaw.replace(/^https?:\/\/arxiv\.org\/abs\//i, "");
        const title = stripXmlAndHtml((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]) || "Untitled Preprint";
        const summary = stripXmlAndHtml((entry.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1]);
        const published = (entry.match(/<published>([\s\S]*?)<\/published>/) || [])[1] || "";
        const year = published ? parseInt(published.slice(0, 4)) || null : null;
        const authorMatches = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)];
        const authors = authorMatches.map((m) => m[1].trim()).slice(0, 6).join(", ") || "Unknown Author";
        const catMatches = [...entry.matchAll(/<category[^>]+term="([^"]+)"/g)];
        const subjects = catMatches.map((m) => m[1]).slice(0, 4);
        const doiMatch = entry.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/);
        const pdfUrl = arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : null;

        return {
            id: `arxiv:${arxivId || Math.random()}`,
            source: "arxiv",
            sourceLabel: "arXiv",
            type: "preprint",
            title,
            authors,
            year,
            abstract: summary,
            publisher: "arXiv Preprint Repository",
            doi: doiMatch ? doiMatch[1].trim() : null,
            pdfUrl,
            externalUrl: idRaw || pdfUrl,
            coverUrl: null,
            citationCount: null,
            isOpenAccess: true,
            subjects,
        };
    });
}

// 3. DOAJ (Free, Zero-Key, Peer-Reviewed Open Access Journals)
async function searchDoaj(query: string, limit: number): Promise<ELibraryResource[]> {
    const encoded = encodeURIComponent(query);
    const res = await fetchWithTimeout(`https://doaj.org/api/search/articles/${encoded}?pageSize=${limit}`);
    if (!res.ok) throw new Error(`DOAJ HTTP ${res.status}`);
    const data = await res.json();

    return (data.results || []).map((item: any): ELibraryResource => {
        const b = item.bibjson || {};
        const authors = (b.author || []).map((a: any) => a.name).filter(Boolean).slice(0, 6).join(", ") || "Unknown Author";
        const doiObj = (b.identifier || []).find((i: any) => i.type === "doi");
        const fulltextLink = (b.link || []).find((l: any) => l.type === "fulltext")?.url || null;
        const pdfUrl = fulltextLink && fulltextLink.toLowerCase().includes(".pdf") ? fulltextLink : null;

        return {
            id: `doaj:${item.id || Math.random()}`,
            source: "doaj",
            sourceLabel: "DOAJ (Peer-Reviewed)",
            type: "journal",
            title: b.title || "Untitled Article",
            authors,
            year: b.year ? parseInt(String(b.year)) || null : null,
            abstract: stripXmlAndHtml(b.abstract),
            publisher: b.journal?.title || b.journal?.publisher || "DOAJ Journal",
            doi: doiObj?.id || null,
            pdfUrl,
            externalUrl: fulltextLink || (doiObj?.id ? `https://doi.org/${doiObj.id}` : null),
            coverUrl: null,
            citationCount: null,
            isOpenAccess: true,
            subjects: (b.subject || []).map((s: any) => s.term).filter(Boolean).slice(0, 4),
        };
    });
}

// 4. Open Library (Free, Zero-Key, 30M+ Books & Textbooks)
async function searchOpenLibrary(query: string, limit: number): Promise<ELibraryResource[]> {
    const params = new URLSearchParams({
        q: query,
        limit: String(limit),
        fields: "key,title,author_name,first_publish_year,publisher,isbn,cover_i,subject,ia,ebook_access",
    });

    const res = await fetchWithTimeout(`https://openlibrary.org/search.json?${params.toString()}`);
    if (!res.ok) throw new Error(`Open Library HTTP ${res.status}`);
    const data = await res.json();

    return (data.docs || []).map((d: any): ELibraryResource => {
        const isReadable = d.ebook_access === "public" || d.ebook_access === "borrowable";
        const iaId = Array.isArray(d.ia) && d.ia.length > 0 ? d.ia[0] : null;
        const coverUrl = d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null;
        const externalUrl = d.key ? `https://openlibrary.org${d.key}` : null;
        const pdfUrl = d.ebook_access === "public" && iaId ? `https://archive.org/details/${iaId}` : null;

        return {
            id: `openlibrary:${d.key || Math.random()}`,
            source: "openlibrary",
            sourceLabel: "Open Library",
            type: "book",
            title: d.title || "Untitled Book",
            authors: (d.author_name || []).slice(0, 5).join(", ") || "Unknown Author",
            year: d.first_publish_year ? Number(d.first_publish_year) : null,
            abstract: Array.isArray(d.isbn) && d.isbn[0] ? `ISBN: ${d.isbn[0]}` : null,
            publisher: Array.isArray(d.publisher) && d.publisher[0] ? d.publisher[0] : "Open Library",
            doi: null,
            pdfUrl,
            externalUrl,
            coverUrl,
            citationCount: null,
            isOpenAccess: isReadable,
            subjects: (d.subject || []).slice(0, 4),
        };
    });
}

// 5. Crossref (Free, Zero-Key Polite Pool, 155M+ DOI Scholarly Records)
async function searchCrossref(query: string, limit: number, yearFrom?: number | null): Promise<ELibraryResource[]> {
    const params = new URLSearchParams({
        query,
        rows: String(limit),
        mailto: POLITE_EMAIL,
    });
    if (yearFrom) params.set("filter", `from-pub-date:${yearFrom}-01-01`);

    const res = await fetchWithTimeout(`https://api.crossref.org/works?${params.toString()}`);
    if (!res.ok) throw new Error(`Crossref HTTP ${res.status}`);
    const data = await res.json();

    return (data.message?.items || []).map((item: any): ELibraryResource => {
        const title = Array.isArray(item.title) ? item.title[0] : item.title || "Untitled Work";
        const authors = (item.author || [])
            .map((a: any) => [a.given, a.family].filter(Boolean).join(" ").trim())
            .filter(Boolean)
            .slice(0, 6)
            .join(", ") || "Unknown Author";
        const dateParts =
            item["published-print"]?.["date-parts"]?.[0] ||
            item["published-online"]?.["date-parts"]?.[0] ||
            item.created?.["date-parts"]?.[0] ||
            [];
        const year = dateParts[0] ? Number(dateParts[0]) : null;
        const pdfLink = (item.link || []).find((l: any) => l["content-type"] === "application/pdf")?.URL || null;
        const journal = Array.isArray(item["container-title"]) ? item["container-title"][0] : item.publisher;

        return {
            id: `crossref:${item.DOI || Math.random()}`,
            source: "crossref",
            sourceLabel: "Crossref",
            type: item.type === "book" || item.type === "monograph" ? "book" : "journal",
            title: stripXmlAndHtml(title) || "Untitled Work",
            authors,
            year,
            abstract: stripXmlAndHtml(item.abstract),
            publisher: journal || item.publisher || null,
            doi: item.DOI || null,
            pdfUrl: pdfLink,
            externalUrl: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : null),
            coverUrl: null,
            citationCount: typeof item["is-referenced-by-count"] === "number" ? item["is-referenced-by-count"] : null,
            isOpenAccess: Boolean(pdfLink),
            subjects: (item.subject || []).slice(0, 4),
        };
    });
}

// 6. Gutendex (Free, Zero-Key, 70,000+ Full-Text Public Domain E-Books)
async function searchGutendex(query: string, limit: number): Promise<ELibraryResource[]> {
    const res = await fetchWithTimeout(`https://gutendex.com/books?search=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error(`Gutendex HTTP ${res.status}`);
    const data = await res.json();

    return (data.results || []).slice(0, limit).map((b: any): ELibraryResource => {
        const authors = (b.authors || []).map((a: any) => a.name).filter(Boolean).join(", ") || "Unknown Author";
        const formats = b.formats || {};
        const readUrl =
            formats["text/html"] ||
            formats["text/html; charset=utf-8"] ||
            formats["application/epub+zip"] ||
            formats["text/plain; charset=utf-8"] ||
            null;
        const coverUrl = formats["image/jpeg"] || null;

        return {
            id: `gutendex:${b.id}`,
            source: "gutendex",
            sourceLabel: "Project Gutenberg",
            type: "book",
            title: b.title || "Untitled Book",
            authors,
            year: null,
            abstract: (b.summaries && b.summaries[0]) || (b.subjects || []).slice(0, 3).join(" • ") || null,
            publisher: "Project Gutenberg (Public Domain)",
            doi: null,
            pdfUrl: readUrl,
            externalUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
            coverUrl,
            citationCount: typeof b.download_count === "number" ? b.download_count : null,
            isOpenAccess: true,
            subjects: (b.subjects || []).slice(0, 4),
        };
    });
}

// 7. Optional Keyed Provider: CORE (Full-Text Theses & Repositories)
async function searchCore(query: string, limit: number, apiKey: string): Promise<ELibraryResource[]> {
    const res = await fetchWithTimeout(
        `https://api.core.ac.uk/v3/search/works?q=${encodeURIComponent(query)}&limit=${limit}`,
        { headers: { Authorization: `Bearer ${apiKey}` } }
    );
    if (!res.ok) throw new Error(`CORE HTTP ${res.status}`);
    const data = await res.json();

    return (data.results || []).map((w: any): ELibraryResource => ({
        id: `core:${w.id}`,
        source: "core",
        sourceLabel: "CORE Repository",
        type: "journal",
        title: w.title || "Untitled Paper",
        authors: (w.authors || []).map((a: any) => a.name).filter(Boolean).slice(0, 6).join(", ") || "Unknown Author",
        year: w.yearPublished ? Number(w.yearPublished) : null,
        abstract: stripXmlAndHtml(w.abstract),
        publisher: w.publisher || (w.journals && w.journals[0]?.title) || "CORE Open Repository",
        doi: w.doi || null,
        pdfUrl: w.downloadUrl || null,
        externalUrl: w.sourceFulltextUrls?.[0] || w.downloadUrl || null,
        coverUrl: null,
        citationCount: typeof w.citationCount === "number" ? w.citationCount : null,
        isOpenAccess: Boolean(w.downloadUrl),
        subjects: (w.fieldOfStudy ? [w.fieldOfStudy] : []),
    }));
}

// 8. Optional Keyed Provider: Semantic Scholar (AI TL;DR Summaries & CS/AI Papers)
async function searchSemanticScholar(query: string, limit: number, apiKey: string): Promise<ELibraryResource[]> {
    const fields = "paperId,title,abstract,year,authors,venue,citationCount,isOpenAccess,openAccessPdf,url,externalIds,tldr";
    const res = await fetchWithTimeout(
        `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${limit}&fields=${fields}`,
        { headers: { "x-api-key": apiKey } }
    );
    if (!res.ok) throw new Error(`Semantic Scholar HTTP ${res.status}`);
    const data = await res.json();

    return (data.data || []).map((p: any): ELibraryResource => ({
        id: `s2:${p.paperId}`,
        source: "semantic_scholar",
        sourceLabel: "Semantic Scholar",
        type: "journal",
        title: p.title || "Untitled Paper",
        authors: (p.authors || []).map((a: any) => a.name).filter(Boolean).slice(0, 6).join(", ") || "Unknown Author",
        year: p.year ? Number(p.year) : null,
        abstract: p.abstract || null,
        publisher: p.venue || "Semantic Scholar",
        doi: p.externalIds?.DOI || null,
        pdfUrl: p.openAccessPdf?.url || null,
        externalUrl: p.url || null,
        coverUrl: null,
        citationCount: typeof p.citationCount === "number" ? p.citationCount : null,
        isOpenAccess: Boolean(p.isOpenAccess || p.openAccessPdf?.url),
        subjects: [],
        tldr: p.tldr?.text || null,
    }));
}

// 9. Optional Keyed Provider: Google Books
async function searchGoogleBooks(query: string, limit: number, apiKey: string): Promise<ELibraryResource[]> {
    const res = await fetchWithTimeout(
        `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=${limit}&key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) throw new Error(`Google Books HTTP ${res.status}`);
    const data = await res.json();

    return (data.items || []).map((item: any): ELibraryResource => {
        const info = item.volumeInfo || {};
        const access = item.accessInfo || {};
        const yearMatch = String(info.publishedDate || "").match(/\d{4}/);
        return {
            id: `gbooks:${item.id}`,
            source: "google_books",
            sourceLabel: "Google Books",
            type: "book",
            title: info.title || "Untitled Book",
            authors: (info.authors || []).join(", ") || "Unknown Author",
            year: yearMatch ? parseInt(yearMatch[0]) : null,
            abstract: stripXmlAndHtml(info.description),
            publisher: info.publisher || "Google Books",
            doi: null,
            pdfUrl: access.pdf?.downloadLink || access.webReaderLink || null,
            externalUrl: info.previewLink || info.infoLink || null,
            coverUrl: info.imageLinks?.thumbnail?.replace("http://", "https://") || null,
            citationCount: null,
            isOpenAccess: Boolean(access.publicDomain || access.pdf?.isAvailable),
            subjects: (info.categories || []).slice(0, 4),
        };
    });
}

// 10. Optional Paid Provider: SerpApi Google Scholar
async function searchSerpApiScholar(query: string, limit: number, apiKey: string): Promise<ELibraryResource[]> {
    const res = await fetchWithTimeout(
        `https://serpapi.com/search.json?engine=google_scholar&q=${encodeURIComponent(query)}&num=${limit}&api_key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) throw new Error(`SerpApi HTTP ${res.status}`);
    const data = await res.json();

    return (data.organic_results || []).slice(0, limit).map((r: any): ELibraryResource => {
        const pdfResource = (r.resources || []).find((rs: any) => rs.file_format === "PDF");
        const yearMatch = String(r.publication_info?.summary || "").match(/\b(19|20)\d{2}\b/);
        return {
            id: `serpapi:${r.result_id || Math.random()}`,
            source: "serpapi",
            sourceLabel: "Google Scholar",
            type: "journal",
            title: r.title || "Untitled Paper",
            authors: r.publication_info?.summary || "Google Scholar",
            year: yearMatch ? parseInt(yearMatch[0]) : null,
            abstract: r.snippet || null,
            publisher: "Google Scholar",
            doi: null,
            pdfUrl: pdfResource?.link || null,
            externalUrl: r.link || null,
            coverUrl: null,
            citationCount: typeof r.inline_links?.cited_by?.total === "number" ? r.inline_links.cited_by.total : null,
            isOpenAccess: Boolean(pdfResource?.link),
            subjects: [],
        };
    });
}

function deduplicateResources(items: ELibraryResource[]): ELibraryResource[] {
    const byKey = new Map<string, ELibraryResource>();
    for (const item of items) {
        const normDoi = item.doi ? `doi:${item.doi.toLowerCase().trim()}` : null;
        const normTitle = `title:${item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60)}`;
        const key = normDoi || normTitle;
        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, item);
        } else {
            // Merge richer metadata into existing record
            byKey.set(key, {
                ...existing,
                pdfUrl: existing.pdfUrl || item.pdfUrl,
                abstract: existing.abstract || item.abstract,
                coverUrl: existing.coverUrl || item.coverUrl,
                doi: existing.doi || item.doi,
                tldr: existing.tldr || item.tldr,
                citationCount: Math.max(existing.citationCount || 0, item.citationCount || 0) || null,
                isOpenAccess: existing.isOpenAccess || item.isOpenAccess,
            });
        }
    }
    return Array.from(byKey.values());
}

export class ELibraryService {
    static async search(
        params: ELibrarySearchParams,
        config?: ELibraryProviderConfig
    ): Promise<ELibrarySearchResponse> {
        const query = (params.query || "").trim();
        if (!query) {
            return { results: [], providerStats: [], totalCount: 0, cached: false };
        }

        const type = params.type || "all";
        const sourceFilter = params.source || "all";
        const limit = Math.min(Math.max(params.limitPerSource || 8, 3), 20);
        const openAccessOnly = Boolean(params.openAccessOnly);
        const yearFrom = params.yearFrom || null;
        const sortBy = params.sortBy || "relevance";

        const enabled = config?.enabledProviders || {};
        const isEnabled = (key: ELibrarySource) => enabled[key] !== false;

        const coreKey = config?.apiKeys?.core || process.env.CORE_API_KEY || "";
        const s2Key = config?.apiKeys?.semanticScholar || process.env.SEMANTIC_SCHOLAR_API_KEY || "";
        const gBooksKey = config?.apiKeys?.googleBooks || process.env.GOOGLE_BOOKS_API_KEY || "";
        const serpKey = config?.apiKeys?.serpApi || process.env.SERPAPI_KEY || "";

        const cacheKey = JSON.stringify({
            query: query.toLowerCase(),
            type,
            sourceFilter,
            openAccessOnly,
            yearFrom,
            sortBy,
            limit,
            hasCore: Boolean(coreKey),
            hasS2: Boolean(s2Key),
            hasGBooks: Boolean(gBooksKey),
            hasSerp: Boolean(serpKey),
            enabled,
        });

        const cached = getCached(cacheKey);
        if (cached) return cached;

        type Task = {
            source: ELibrarySource;
            label: string;
            run: () => Promise<ELibraryResource[]>;
        };

        const tasks: Task[] = [];
        const wantsSource = (src: ELibrarySource, matchesType: boolean) =>
            isEnabled(src) && (sourceFilter === "all" || sourceFilter === src) && (type === "all" || matchesType);

        if (wantsSource("openalex", type === "journal" || type === "book")) {
            tasks.push({
                source: "openalex",
                label: "OpenAlex",
                run: () => searchOpenAlex(query, limit, openAccessOnly, yearFrom),
            });
        }
        if (wantsSource("arxiv", type === "preprint" || type === "journal")) {
            tasks.push({
                source: "arxiv",
                label: "arXiv",
                run: () => searchArxiv(query, limit),
            });
        }
        if (wantsSource("doaj", type === "journal")) {
            tasks.push({
                source: "doaj",
                label: "DOAJ",
                run: () => searchDoaj(query, limit),
            });
        }
        if (wantsSource("openlibrary", type === "book")) {
            tasks.push({
                source: "openlibrary",
                label: "Open Library",
                run: () => searchOpenLibrary(query, limit),
            });
        }
        if (wantsSource("crossref", type === "journal" || type === "book")) {
            tasks.push({
                source: "crossref",
                label: "Crossref",
                run: () => searchCrossref(query, Math.min(limit, 6), yearFrom),
            });
        }
        if (wantsSource("gutendex", type === "book")) {
            tasks.push({
                source: "gutendex",
                label: "Project Gutenberg",
                run: () => searchGutendex(query, Math.min(limit, 6)),
            });
        }
        if (coreKey && wantsSource("core", type === "journal")) {
            tasks.push({
                source: "core",
                label: "CORE",
                run: () => searchCore(query, limit, coreKey),
            });
        }
        if (s2Key && wantsSource("semantic_scholar", type === "journal")) {
            tasks.push({
                source: "semantic_scholar",
                label: "Semantic Scholar",
                run: () => searchSemanticScholar(query, limit, s2Key),
            });
        }
        if (gBooksKey && wantsSource("google_books", type === "book")) {
            tasks.push({
                source: "google_books",
                label: "Google Books",
                run: () => searchGoogleBooks(query, limit, gBooksKey),
            });
        }
        if (serpKey && wantsSource("serpapi", type === "journal")) {
            tasks.push({
                source: "serpapi",
                label: "Google Scholar",
                run: () => searchSerpApiScholar(query, limit, serpKey),
            });
        }

        const settled = await Promise.all(
            tasks.map(async (t) => {
                const start = Date.now();
                try {
                    const items = await t.run();
                    return {
                        source: t.source,
                        label: t.label,
                        status: "ok" as const,
                        items,
                        latencyMs: Date.now() - start,
                    };
                } catch (err) {
                    console.error(`[ELibraryService] ${t.source} failed:`, (err as Error)?.message || err);
                    return {
                        source: t.source,
                        label: t.label,
                        status: "error" as const,
                        items: [] as ELibraryResource[],
                        latencyMs: Date.now() - start,
                    };
                }
            })
        );

        let allItems = settled.flatMap((s) => s.items);
        allItems = deduplicateResources(allItems);

        // Apply post-filters uniformly across all providers
        if (type !== "all") {
            allItems = allItems.filter((item) => item.type === type);
        }
        if (openAccessOnly) {
            allItems = allItems.filter((item) => item.isOpenAccess || Boolean(item.pdfUrl));
        }
        if (yearFrom) {
            allItems = allItems.filter((item) => !item.year || item.year >= yearFrom);
        }

        // Sort results
        if (sortBy === "citations") {
            allItems.sort((a, b) => (b.citationCount || 0) - (a.citationCount || 0));
        } else if (sortBy === "newest") {
            allItems.sort((a, b) => (b.year || 0) - (a.year || 0));
        } else {
            // Relevance: prioritize items with direct PDF / Open Access + higher citations
            allItems.sort((a, b) => {
                const scoreA = (a.pdfUrl ? 3 : 0) + (a.isOpenAccess ? 2 : 0) + (a.abstract ? 1 : 0);
                const scoreB = (b.pdfUrl ? 3 : 0) + (b.isOpenAccess ? 2 : 0) + (b.abstract ? 1 : 0);
                return scoreB - scoreA;
            });
        }

        const payload: ELibrarySearchResponse = {
            results: allItems,
            providerStats: settled.map((s) => ({
                source: s.source,
                label: s.label,
                count: s.items.length,
                status: s.status,
                latencyMs: s.latencyMs,
            })),
            totalCount: allItems.length,
            cached: false,
        };

        setCached(cacheKey, payload);
        return payload;
    }
}
