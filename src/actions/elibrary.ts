"use server";

import { db } from "@/db/db";
import { elibraryBookmarks, elibrarySearchLogs, systemSettings } from "@/db/schema";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import { auth } from "@/auth";
import { hasRole } from "@/lib/rbac";
import {
    ELibraryService,
    type ELibrarySearchParams,
    type ELibraryResource,
    type ELibraryProviderConfig,
} from "@/services/ELibraryService";

const SETTING_KEYS = [
    "elibrary_enabled_providers",
    "elibrary_core_api_key",
    "elibrary_s2_api_key",
    "elibrary_google_books_api_key",
    "elibrary_serpapi_key",
] as const;

async function loadProviderConfig(): Promise<ELibraryProviderConfig> {
    try {
        const rows = await db
            .select()
            .from(systemSettings)
            .where(inArray(systemSettings.settingKey, [...SETTING_KEYS]));

        const map: Record<string, string> = {};
        for (const r of rows) {
            if (r.settingKey && r.settingValue !== null && r.settingValue !== undefined) {
                map[r.settingKey] = String(r.settingValue);
            }
        }

        let enabledProviders: Record<string, boolean> = {};
        if (map.elibrary_enabled_providers) {
            try {
                enabledProviders = JSON.parse(map.elibrary_enabled_providers);
            } catch {}
        }

        return {
            enabledProviders,
            apiKeys: {
                core: map.elibrary_core_api_key || process.env.CORE_API_KEY || "",
                semanticScholar: map.elibrary_s2_api_key || process.env.SEMANTIC_SCHOLAR_API_KEY || "",
                googleBooks: map.elibrary_google_books_api_key || process.env.GOOGLE_BOOKS_API_KEY || "",
                serpApi: map.elibrary_serpapi_key || process.env.SERPAPI_KEY || "",
            },
        };
    } catch {
        return { enabledProviders: {}, apiKeys: {} };
    }
}

export async function searchELibraryAction(params: ELibrarySearchParams) {
    try {
        const query = (params.query || "").trim();
        if (!query) {
            return { success: true, data: { results: [], providerStats: [], totalCount: 0, cached: false } };
        }

        const config = await loadProviderConfig();
        const response = await ELibraryService.search(params, config);

        // Lightweight non-blocking analytics log
        try {
            const session = await auth().catch(() => null);
            const userId = session?.user?.id ? parseInt(String(session.user.id)) : null;
            await db.insert(elibrarySearchLogs).values({
                userId: userId && !isNaN(userId) ? userId : null,
                query: query.slice(0, 250),
                sourceFilter: String(params.source || "all"),
                resultsCount: response.totalCount,
            });
        } catch {}

        return { success: true, data: response };
    } catch (error: any) {
        console.error("searchELibraryAction error:", error);
        return { success: false, error: error?.message || "Search failed" };
    }
}

export async function getMyResearchBookmarksAction() {
    try {
        const session = await auth();
        const userId = Number((session?.user as any)?.id || 0);
        if (!userId) return { success: false, error: "Please log in to view your research shelf.", data: [] };

        const rows = await db
            .select()
            .from(elibraryBookmarks)
            .where(eq(elibraryBookmarks.userId, userId))
            .orderBy(desc(elibraryBookmarks.createdAt));

        return { success: true, data: rows };
    } catch (error: any) {
        return { success: false, error: error?.message || "Failed to load bookmarks", data: [] };
    }
}

export async function saveResearchBookmarkAction(
    resource: ELibraryResource,
    folderName = "General Research",
    notes = ""
) {
    try {
        const session = await auth();
        const userId = Number((session?.user as any)?.id || 0);
        if (!userId) return { success: false, error: "Please log in to save research items." };

        const existing = await db
            .select({ id: elibraryBookmarks.id })
            .from(elibraryBookmarks)
            .where(
                and(
                    eq(elibraryBookmarks.userId, userId),
                    eq(elibraryBookmarks.externalId, resource.id.slice(0, 250)),
                    eq(elibraryBookmarks.source, resource.source)
                )
            )
            .limit(1);

        if (existing.length > 0) {
            await db
                .update(elibraryBookmarks)
                .set({
                    folderName: folderName.trim() || "General Research",
                    notes: notes || null,
                })
                .where(eq(elibraryBookmarks.id, existing[0].id));
            return { success: true, updated: true, id: existing[0].id };
        }

        const [inserted] = await db.insert(elibraryBookmarks).values({
            userId,
            externalId: resource.id.slice(0, 250),
            source: resource.source,
            resourceType: resource.type,
            title: resource.title.slice(0, 490),
            authors: resource.authors || null,
            publicationYear: resource.year || null,
            publisher: resource.publisher ? resource.publisher.slice(0, 250) : null,
            doi: resource.doi ? resource.doi.slice(0, 250) : null,
            pdfUrl: resource.pdfUrl || null,
            externalUrl: resource.externalUrl || null,
            coverUrl: resource.coverUrl || null,
            abstract: resource.abstract || null,
            folderName: folderName.trim() || "General Research",
            notes: notes || null,
        });

        return { success: true, updated: false, id: (inserted as any)?.insertId };
    } catch (error: any) {
        console.error("saveResearchBookmarkAction error:", error);
        return { success: false, error: error?.message || "Failed to save bookmark" };
    }
}

export async function updateResearchBookmarkAction(id: number, folderName: string, notes: string) {
    try {
        const session = await auth();
        const userId = Number((session?.user as any)?.id || 0);
        if (!userId) return { success: false, error: "Unauthorized" };

        await db
            .update(elibraryBookmarks)
            .set({
                folderName: folderName.trim() || "General Research",
                notes: notes || null,
            })
            .where(and(eq(elibraryBookmarks.id, id), eq(elibraryBookmarks.userId, userId)));

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error?.message || "Update failed" };
    }
}

export async function deleteResearchBookmarkAction(id: number) {
    try {
        const session = await auth();
        const userId = Number((session?.user as any)?.id || 0);
        if (!userId) return { success: false, error: "Unauthorized" };

        await db
            .delete(elibraryBookmarks)
            .where(and(eq(elibraryBookmarks.id, id), eq(elibraryBookmarks.userId, userId)));

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error?.message || "Delete failed" };
    }
}

export async function getELibraryAdminConfigAction() {
    try {
        const allowed = await hasRole(["admin", "superadmin", "librarian", "icitify_dev", "registrar"]);
        if (!allowed) return { success: false, error: "Unauthorized" };

        const config = await loadProviderConfig();
        const mask = (v?: string) => (v && v.length > 6 ? `••••••${v.slice(-4)}` : v ? "••••" : "");

        const topQueries = await db
            .select({
                query: elibrarySearchLogs.query,
                count: sql<number>`COUNT(*)`.mapWith(Number),
            })
            .from(elibrarySearchLogs)
            .groupBy(elibrarySearchLogs.query)
            .orderBy(sql`COUNT(*) DESC`)
            .limit(10)
            .catch(() => []);

        const [totals] = await db
            .select({
                totalBookmarks: sql<number>`COUNT(*)`.mapWith(Number),
            })
            .from(elibraryBookmarks)
            .catch(() => [{ totalBookmarks: 0 }]);

        const [searchTotals] = await db
            .select({
                totalSearches: sql<number>`COUNT(*)`.mapWith(Number),
            })
            .from(elibrarySearchLogs)
            .catch(() => [{ totalSearches: 0 }]);

        return {
            success: true,
            data: {
                enabledProviders: config.enabledProviders,
                configuredKeys: {
                    core: Boolean(config.apiKeys.core),
                    coreMasked: mask(config.apiKeys.core),
                    semanticScholar: Boolean(config.apiKeys.semanticScholar),
                    semanticScholarMasked: mask(config.apiKeys.semanticScholar),
                    googleBooks: Boolean(config.apiKeys.googleBooks),
                    googleBooksMasked: mask(config.apiKeys.googleBooks),
                    serpApi: Boolean(config.apiKeys.serpApi),
                    serpApiMasked: mask(config.apiKeys.serpApi),
                },
                analytics: {
                    totalSearches: searchTotals?.totalSearches || 0,
                    totalBookmarks: totals?.totalBookmarks || 0,
                    topQueries,
                },
            },
        };
    } catch (error: any) {
        return { success: false, error: error?.message || "Failed to load admin config" };
    }
}

async function upsertSetting(key: string, value: string) {
    const existing = await db
        .select({ id: systemSettings.id })
        .from(systemSettings)
        .where(eq(systemSettings.settingKey, key))
        .limit(1);

    if (existing.length > 0) {
        await db.update(systemSettings).set({ settingValue: value }).where(eq(systemSettings.id, existing[0].id));
    } else {
        await db.insert(systemSettings).values({
            settingKey: key,
            settingValue: value,
            category: "elibrary",
            description: `E-Library setting: ${key}`,
        });
    }
}

export async function saveELibraryAdminConfigAction(payload: {
    enabledProviders: Record<string, boolean>;
    apiKeys?: {
        core?: string;
        semanticScholar?: string;
        googleBooks?: string;
        serpApi?: string;
    };
}) {
    try {
        const allowed = await hasRole(["admin", "superadmin", "librarian", "icitify_dev"]);
        if (!allowed) return { success: false, error: "Unauthorized" };

        await upsertSetting("elibrary_enabled_providers", JSON.stringify(payload.enabledProviders || {}));

        if (payload.apiKeys?.core !== undefined && payload.apiKeys.core.trim() !== "") {
            await upsertSetting("elibrary_core_api_key", payload.apiKeys.core.trim());
        }
        if (payload.apiKeys?.semanticScholar !== undefined && payload.apiKeys.semanticScholar.trim() !== "") {
            await upsertSetting("elibrary_s2_api_key", payload.apiKeys.semanticScholar.trim());
        }
        if (payload.apiKeys?.googleBooks !== undefined && payload.apiKeys.googleBooks.trim() !== "") {
            await upsertSetting("elibrary_google_books_api_key", payload.apiKeys.googleBooks.trim());
        }
        if (payload.apiKeys?.serpApi !== undefined && payload.apiKeys.serpApi.trim() !== "") {
            await upsertSetting("elibrary_serpapi_key", payload.apiKeys.serpApi.trim());
        }

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error?.message || "Failed to save settings" };
    }
}
