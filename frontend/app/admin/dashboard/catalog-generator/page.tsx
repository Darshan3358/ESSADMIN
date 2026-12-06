'use client';

import { useEffect, useRef, useState } from 'react';
import {
    Sparkles, FolderSearch, Play, Square, Layers, Download,
    CheckCircle2, XCircle, UploadCloud, Edit3, AlertTriangle,
    RefreshCw, Search, CheckSquare, Square as SquareIcon, X
} from 'lucide-react';
import { getFullImageUrl } from '@/lib/api';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001/api';

interface CatalogDraft {
    _id: string;
    filename: string;
    relativePath: string;
    sha256: string;
    duplicateFiles: string[];
    galleryFiles: string[];
    name: string;
    description: string;
    category: string;
    brand: string;
    features: string[];
    color: string;
    material: string;
    keywords: string[];
    isNonProduct: boolean;
    nonProductReason: string;
    aiConfidence: number;
    aiProvider: string;
    price: number;
    selling_price: number;
    profit: number;
    status: 'pending_ai' | 'analyzed' | 'excluded_non_product' | 'approved' | 'rejected' | 'imported' | 'failed';
    reviewNotes: string;
    errorMessage: string;
    cloudinaryUrl: string;
}

interface Stats {
    totalFiles: number;
    uniqueImages: number;
    duplicates: number;
    pending: number;
    analyzed: number;
    excludedNonProduct: number;
    approved: number;
    rejected: number;
    imported: number;
    failed: number;
    remaining: number;
    aiConfigured: boolean;
    aiProvider: string;
}

const STATUS_BADGE: Record<string, { label: string; bg: string; color: string }> = {
    pending_ai: { label: 'Pending AI', bg: 'rgba(148,163,184,0.15)', color: '#94a3b8' },
    analyzed: { label: 'Needs Review', bg: 'rgba(59,130,246,0.18)', color: '#60a5fa' },
    excluded_non_product: { label: 'Non-Product', bg: 'rgba(245,158,11,0.18)', color: '#fbbf24' },
    approved: { label: 'Approved', bg: 'rgba(16,185,129,0.18)', color: '#34d399' },
    rejected: { label: 'Rejected', bg: 'rgba(239,68,68,0.18)', color: '#f87171' },
    imported: { label: 'Imported', bg: 'rgba(139,92,246,0.22)', color: '#c4b5fd' },
    failed: { label: 'Failed', bg: 'rgba(239,68,68,0.22)', color: '#fca5a5' },
};

export default function CatalogGeneratorPage() {
    const [drafts, setDrafts] = useState<CatalogDraft[]>([]);
    const [stats, setStats] = useState<Stats | null>(null);
    const [categories, setCategories] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyAction, setBusyAction] = useState<string>('');
    const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

    const [statusFilter, setStatusFilter] = useState('all');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    const [editing, setEditing] = useState<CatalogDraft | null>(null);
    const [editForm, setEditForm] = useState<any>({});
    const stopLoopRef = useRef(false);

    const getHeaders = () => {
        const token = typeof window !== 'undefined' ? sessionStorage.getItem('adminToken') : '';
        return {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        };
    };

    const fetchDrafts = async (targetPage = page) => {
        setLoading(true);
        try {
            const params = new URLSearchParams({
                page: String(targetPage),
                limit: '24',
                status: statusFilter,
                category: categoryFilter,
                search,
            });
            const res = await fetch(`${API_URL}/admin/catalog-generator/drafts?${params}`, {
                headers: getHeaders(),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Failed to load drafts');
            setDrafts(data.drafts || []);
            setStats(data.stats || null);
            setCategories(data.categories || []);
            setTotalPages(data.pagination?.pages || 1);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDrafts(1);
        setPage(1);
        setSelectedIds([]);
    }, [statusFilter, categoryFilter]);

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        setPage(1);
        fetchDrafts(1);
    };

    const handleScan = async () => {
        setBusyAction('scan');
        setBannerMsg(null);
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/scan`, {
                method: 'POST',
                headers: getHeaders(),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Scan failed');
            setStats(data.stats);
            setBannerMsg({
                type: 'ok',
                text: `Scanned ${data.totalFilesScanned} files: ${data.uniqueImages} unique, ${data.exactDuplicatesFound} exact duplicates removed, ${data.newlyQueued} newly queued.`,
            });
            await fetchDrafts(1);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const runAnalyzeBatch = async (includeFailed = false) => {
        const res = await fetch(`${API_URL}/admin/catalog-generator/analyze`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ batchSize: 10, includeFailed }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Analysis failed');
        setStats(data.stats);
        return data;
    };

    const handleAnalyzeAll = async (includeFailed = false) => {
        stopLoopRef.current = false;
        setBusyAction('analyze');
        setBannerMsg(null);
        let totalProcessed = 0;
        let totalOk = 0;
        let totalErr = 0;

        try {
            while (!stopLoopRef.current) {
                const data = await runAnalyzeBatch(includeFailed);
                totalProcessed += data.processed;
                totalOk += data.succeeded + data.excluded;
                totalErr += data.failed;
                await fetchDrafts(page);
                if (data.processed === 0 || (includeFailed ? data.stats.remaining === 0 : data.stats.pending === 0)) {
                    break;
                }
                includeFailed = false;
            }
            setBannerMsg({
                type: totalErr > 0 && totalOk === 0 ? 'err' : 'ok',
                text: `AI analysis finished: ${totalProcessed} processed (${totalOk} succeeded, ${totalErr} failed).`,
            });
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const handleGroupGallery = async () => {
        setBusyAction('group');
        setBannerMsg(null);
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/group`, {
                method: 'POST',
                headers: getHeaders(),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Grouping failed');
            setStats(data.stats);
            setBannerMsg({ type: 'ok', text: `Grouped ${data.mergedCount} matching images into product galleries.` });
            await fetchDrafts(page);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const handleBulkStatus = async (status: 'approved' | 'rejected') => {
        if (selectedIds.length === 0) return;
        setBusyAction('bulk');
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/bulk-status`, {
                method: 'POST',
                headers: getHeaders(),
                body: JSON.stringify({ draftIds: selectedIds, status }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Bulk update failed');
            setSelectedIds([]);
            setBannerMsg({ type: 'ok', text: `Updated ${data.modifiedCount} items to ${status}.` });
            await fetchDrafts(page);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const handleQuickStatus = async (id: string, status: 'approved' | 'rejected') => {
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/drafts/${id}`, {
                method: 'PUT',
                headers: getHeaders(),
                body: JSON.stringify({ status }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Update failed');
            setStats(data.stats);
            setDrafts((prev) => prev.map((d) => (d._id === id ? data.draft : d)));
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        }
    };

    const handleImportApproved = async (specificIds?: string[]) => {
        setBusyAction('import');
        setBannerMsg(null);
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/import`, {
                method: 'POST',
                headers: getHeaders(),
                body: JSON.stringify(specificIds ? { draftIds: specificIds } : {}),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Import failed');
            setStats(data.stats);
            setBannerMsg({
                type: data.failed > 0 && data.imported === 0 ? 'err' : 'ok',
                text: `Imported ${data.imported} products to MongoDB + Cloudinary (${data.failed} failed).`,
            });
            await fetchDrafts(page);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const handleExport = async (format: 'csv' | 'json') => {
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/export?format=${format}`, {
                headers: getHeaders(),
            });
            if (!res.ok) throw new Error('Export failed');
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `catalog-preview.${format}`;
            a.click();
            URL.revokeObjectURL(url);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        }
    };

    const openEditModal = (draft: CatalogDraft) => {
        setEditing(draft);
        setEditForm({
            name: draft.name,
            description: draft.description,
            category: draft.category,
            brand: draft.brand,
            color: draft.color,
            material: draft.material,
            features: (draft.features || []).join(', '),
            keywords: (draft.keywords || []).join(', '),
            price: draft.price || 0,
            selling_price: draft.selling_price || 0,
            status: draft.status,
        });
    };

    const saveEdit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editing) return;
        setBusyAction('save');
        try {
            const res = await fetch(`${API_URL}/admin/catalog-generator/drafts/${editing._id}`, {
                method: 'PUT',
                headers: getHeaders(),
                body: JSON.stringify({
                    ...editForm,
                    features: String(editForm.features || '').split(',').map((s) => s.trim()).filter(Boolean),
                    keywords: String(editForm.keywords || '').split(',').map((s) => s.trim()).filter(Boolean),
                    price: Number(editForm.price) || 0,
                    selling_price: Number(editForm.selling_price) || 0,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Save failed');
            setDrafts((prev) => prev.map((d) => (d._id === editing._id ? data.draft : d)));
            setStats(data.stats);
            setEditing(null);
        } catch (err: any) {
            setBannerMsg({ type: 'err', text: err.message });
        } finally {
            setBusyAction('');
        }
    };

    const toggleSelect = (id: string) => {
        setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    };

    const selectAllOnPage = () => {
        if (selectedIds.length === drafts.length) setSelectedIds([]);
        else setSelectedIds(drafts.map((d) => d._id));
    };

    const progressPct = stats && stats.uniqueImages > 0
        ? Math.round(((stats.uniqueImages - stats.remaining) / stats.uniqueImages) * 100)
        : 0;

    return (
        <div style={{ padding: '28px', color: 'white', maxWidth: '1440px', margin: '0 auto' }}>
            {/* Header */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px', marginBottom: '24px' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                        <Sparkles size={24} color="#60a5fa" />
                        <h1 style={{ fontSize: '24px', fontWeight: 800, margin: 0 }}>AI Bulk Catalog Generator</h1>
                    </div>
                    <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: '13px', margin: 0 }}>
                        Scan local <code>product_images/</code>, deduplicate with SHA-256, generate AI product details, review, and import to Cloudinary + MongoDB.
                    </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                    <button onClick={handleScan} disabled={!!busyAction} style={btnStyle('#1e293b', '#e2e8f0')}>
                        <FolderSearch size={16} /> {busyAction === 'scan' ? 'Scanning...' : '1. Scan Images'}
                    </button>

                    {busyAction === 'analyze' ? (
                        <button onClick={() => { stopLoopRef.current = true; }} style={btnStyle('#7f1d1d', '#fecaca')}>
                            <Square size={16} /> Stop AI
                        </button>
                    ) : (
                        <button onClick={() => handleAnalyzeAll(false)} disabled={!!busyAction || !stats?.aiConfigured} style={btnStyle('#2563eb', '#ffffff')}>
                            <Play size={16} /> 2. Analyze Remaining ({stats?.pending ?? 0})
                        </button>
                    )}

                    {(stats?.failed ?? 0) > 0 && busyAction !== 'analyze' && (
                        <button onClick={() => handleAnalyzeAll(true)} disabled={!!busyAction} style={btnStyle('#78350f', '#fde68a')}>
                            <RefreshCw size={16} /> Retry Failed ({stats?.failed})
                        </button>
                    )}

                    <button onClick={handleGroupGallery} disabled={!!busyAction} style={btnStyle('#1e293b', '#93c5fd')}>
                        <Layers size={16} /> 3. Group Galleries
                    </button>

                    <button onClick={() => handleExport('csv')} style={btnStyle('#0f172a', '#cbd5e1')}>
                        <Download size={16} /> CSV
                    </button>
                    <button onClick={() => handleExport('json')} style={btnStyle('#0f172a', '#cbd5e1')}>
                        <Download size={16} /> JSON
                    </button>

                    <button onClick={() => handleImportApproved()} disabled={!!busyAction || (stats?.approved ?? 0) === 0} style={btnStyle('#059669', '#ffffff')}>
                        <UploadCloud size={16} /> {busyAction === 'import' ? 'Importing...' : `4. Import Approved (${stats?.approved ?? 0})`}
                    </button>
                </div>
            </div>

            {/* AI Key Notice */}
            {stats && !stats.aiConfigured && (
                <div style={{
                    padding: '14px 18px', borderRadius: '12px', marginBottom: '18px',
                    background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)',
                    color: '#fcd34d', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px',
                }}>
                    <AlertTriangle size={18} />
                    <span>Set <code>GEMINI_API_KEY</code> (or <code>OPENAI_API_KEY</code>) in <code>backend/.env</code> and restart the backend to enable AI vision analysis.</span>
                </div>
            )}

            {bannerMsg && (
                <div style={{
                    padding: '12px 16px', borderRadius: '10px', marginBottom: '18px', fontSize: '13px',
                    background: bannerMsg.type === 'ok' ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
                    border: `1px solid ${bannerMsg.type === 'ok' ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
                    color: bannerMsg.type === 'ok' ? '#6ee7b7' : '#fca5a5',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                    <span>{bannerMsg.text}</span>
                    <button onClick={() => setBannerMsg(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}><X size={16} /></button>
                </div>
            )}

            {/* Stats & Progress */}
            {stats && (
                <div style={{ marginBottom: '22px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '12px' }}>
                        {[
                            ['Total Files', stats.totalFiles, '#94a3b8'],
                            ['Unique Images', stats.uniqueImages, '#60a5fa'],
                            ['Duplicates', stats.duplicates, '#cbd5e1'],
                            ['Needs Review', stats.analyzed, '#38bdf8'],
                            ['Non-Product', stats.excludedNonProduct, '#fbbf24'],
                            ['Approved', stats.approved, '#34d399'],
                            ['Imported', stats.imported, '#c4b5fd'],
                            ['Failed', stats.failed, '#f87171'],
                            ['Remaining', stats.remaining, '#f472b6'],
                        ].map(([label, val, col]) => (
                            <div key={String(label)} style={{
                                background: 'rgba(15,23,42,0.75)', border: '1px solid rgba(255,255,255,0.08)',
                                borderRadius: '12px', padding: '12px 14px',
                            }}>
                                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', fontWeight: 700 }}>{label}</div>
                                <div style={{ fontSize: '20px', fontWeight: 800, color: String(col), marginTop: '4px' }}>{val}</div>
                            </div>
                        ))}
                    </div>
                    <div style={{ background: 'rgba(255,255,255,0.08)', height: '8px', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ width: `${progressPct}%`, height: '100%', background: 'linear-gradient(90deg, #3b82f6, #10b981)', transition: 'width 0.3s' }} />
                    </div>
                </div>
            )}

            {/* Filters & Bulk Actions */}
            <div style={{
                display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between',
                background: 'rgba(15,23,42,0.7)', padding: '14px', borderRadius: '14px',
                border: '1px solid rgba(255,255,255,0.08)', marginBottom: '20px',
            }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputStyle}>
                        <option value="all">All Statuses</option>
                        <option value="pending_ai">Pending AI</option>
                        <option value="analyzed">Needs Review</option>
                        <option value="approved">Approved</option>
                        <option value="excluded_non_product">Non-Product</option>
                        <option value="failed">Failed</option>
                        <option value="rejected">Rejected</option>
                        <option value="imported">Imported</option>
                    </select>

                    <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={inputStyle}>
                        <option value="all">All Categories</option>
                        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>

                    <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '6px' }}>
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search name, brand, filename..."
                            style={{ ...inputStyle, width: '220px' }}
                        />
                        <button type="submit" style={btnStyle('#1e293b', '#e2e8f0')}><Search size={15} /></button>
                    </form>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <button onClick={selectAllOnPage} style={btnStyle('#1e293b', '#cbd5e1')}>
                        {selectedIds.length === drafts.length && drafts.length > 0 ? <CheckSquare size={15} /> : <SquareIcon size={15} />}
                        Select Page ({selectedIds.length})
                    </button>
                    {selectedIds.length > 0 && (
                        <>
                            <button onClick={() => handleBulkStatus('approved')} style={btnStyle('#065f46', '#6ee7b7')}>
                                <CheckCircle2 size={15} /> Approve Selected
                            </button>
                            <button onClick={() => handleBulkStatus('rejected')} style={btnStyle('#7f1d1d', '#fca5a5')}>
                                <XCircle size={15} /> Reject Selected
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Cards Grid */}
            {loading ? (
                <div style={{ padding: '60px', textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>Loading catalog drafts...</div>
            ) : drafts.length === 0 ? (
                <div style={{ padding: '60px', textAlign: 'center', color: 'rgba(255,255,255,0.5)', background: 'rgba(15,23,42,0.5)', borderRadius: '16px' }}>
                    No items match this filter. Click <strong>1. Scan Images</strong> to scan <code>product_images/</code>.
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '16px' }}>
                    {drafts.map((d) => {
                        const badge = STATUS_BADGE[d.status] || STATUS_BADGE.pending_ai;
                        const isSelected = selectedIds.includes(d._id);
                        const imgSrc = d.cloudinaryUrl || getFullImageUrl(`/product_images/${d.relativePath}`);
                        return (
                            <div key={d._id} style={{
                                background: 'rgba(15,23,42,0.8)',
                                border: isSelected ? '1px solid #3b82f6' : '1px solid rgba(255,255,255,0.08)',
                                borderRadius: '14px', overflow: 'hidden', display: 'flex', flexDirection: 'column',
                            }}>
                                <div style={{ position: 'relative', height: '190px', background: '#0f172a' }}>
                                    <img src={imgSrc} alt={d.name || d.filename} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                                    <button
                                        onClick={() => toggleSelect(d._id)}
                                        style={{
                                            position: 'absolute', top: '10px', left: '10px',
                                            background: 'rgba(2,6,23,0.75)', border: '1px solid rgba(255,255,255,0.2)',
                                            borderRadius: '8px', padding: '5px', color: isSelected ? '#60a5fa' : '#cbd5e1', cursor: 'pointer',
                                        }}
                                    >
                                        {isSelected ? <CheckSquare size={16} /> : <SquareIcon size={16} />}
                                    </button>
                                    <span style={{
                                        position: 'absolute', top: '10px', right: '10px',
                                        padding: '4px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 700,
                                        background: badge.bg, color: badge.color,
                                    }}>
                                        {badge.label}
                                    </span>
                                    {(d.galleryFiles?.length || 0) > 0 && (
                                        <span style={{
                                            position: 'absolute', bottom: '10px', right: '10px',
                                            padding: '3px 8px', borderRadius: '8px', fontSize: '11px', fontWeight: 700,
                                            background: 'rgba(2,6,23,0.8)', color: '#93c5fd',
                                        }}>
                                            +{d.galleryFiles.length} gallery
                                        </span>
                                    )}
                                </div>

                                <div style={{ padding: '14px', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <div style={{ fontWeight: 700, fontSize: '14px', lineHeight: 1.3 }}>{d.name || d.filename}</div>
                                    <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.55)', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                        <span>{d.category || 'Uncategorized'}</span>
                                        {d.brand && <span>• {d.brand}</span>}
                                        {d.color && <span>• {d.color}</span>}
                                        {d.aiConfidence > 0 && <span>• {d.aiConfidence}% conf</span>}
                                    </div>
                                    {d.description && (
                                        <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.65)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                            {d.description}
                                        </div>
                                    )}
                                    {d.nonProductReason && (
                                        <div style={{ fontSize: '11px', color: '#fbbf24' }}>Non-product: {d.nonProductReason}</div>
                                    )}
                                    {d.errorMessage && (
                                        <div style={{ fontSize: '11px', color: '#fca5a5' }}>Error: {d.errorMessage}</div>
                                    )}
                                    <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: 'auto' }}>
                                        Cost: ${d.price || 0} | Sell: ${d.selling_price || 0} | Profit: ${d.profit || 0}
                                    </div>

                                    <div style={{ display: 'flex', gap: '6px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                                        <button onClick={() => openEditModal(d)} style={{ ...btnStyle('#1e293b', '#e2e8f0'), flex: 1, justifyContent: 'center' }}>
                                            <Edit3 size={14} /> Edit
                                        </button>
                                        {d.status !== 'imported' && (
                                            <>
                                                <button onClick={() => handleQuickStatus(d._id, 'approved')} style={btnStyle('#065f46', '#6ee7b7')} title="Approve">
                                                    <CheckCircle2 size={14} />
                                                </button>
                                                <button onClick={() => handleQuickStatus(d._id, 'rejected')} style={btnStyle('#7f1d1d', '#fca5a5')} title="Reject">
                                                    <XCircle size={14} />
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', marginTop: '24px' }}>
                    <button disabled={page <= 1} onClick={() => { const p = page - 1; setPage(p); fetchDrafts(p); }} style={btnStyle('#1e293b', '#e2e8f0')}>Prev</button>
                    <span style={{ alignSelf: 'center', fontSize: '13px', color: 'rgba(255,255,255,0.6)' }}>Page {page} of {totalPages}</span>
                    <button disabled={page >= totalPages} onClick={() => { const p = page + 1; setPage(p); fetchDrafts(p); }} style={btnStyle('#1e293b', '#e2e8f0')}>Next</button>
                </div>
            )}

            {/* Edit Modal */}
            {editing && (
                <div style={{
                    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 200,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
                }}>
                    <form onSubmit={saveEdit} style={{
                        width: '100%', maxWidth: '620px', maxHeight: '90vh', overflowY: 'auto',
                        background: '#0f172a', border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '16px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px',
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Review & Edit Product</h2>
                            <button type="button" onClick={() => setEditing(null)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}><X size={20} /></button>
                        </div>

                        <label style={labelStyle}>Product Name
                            <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} style={modalInputStyle} required />
                        </label>
                        <label style={labelStyle}>Description
                            <textarea rows={3} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} style={modalInputStyle} required />
                        </label>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <label style={labelStyle}>Category
                                <input value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} style={modalInputStyle} required />
                            </label>
                            <label style={labelStyle}>Brand
                                <input value={editForm.brand} onChange={(e) => setEditForm({ ...editForm, brand: e.target.value })} style={modalInputStyle} />
                            </label>
                            <label style={labelStyle}>Color
                                <input value={editForm.color} onChange={(e) => setEditForm({ ...editForm, color: e.target.value })} style={modalInputStyle} />
                            </label>
                            <label style={labelStyle}>Material
                                <input value={editForm.material} onChange={(e) => setEditForm({ ...editForm, material: e.target.value })} style={modalInputStyle} />
                            </label>
                        </div>

                        <label style={labelStyle}>Features (comma-separated)
                            <input value={editForm.features} onChange={(e) => setEditForm({ ...editForm, features: e.target.value })} style={modalInputStyle} />
                        </label>
                        <label style={labelStyle}>Keywords (comma-separated)
                            <input value={editForm.keywords} onChange={(e) => setEditForm({ ...editForm, keywords: e.target.value })} style={modalInputStyle} />
                        </label>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                            <label style={labelStyle}>Price (Cost)
                                <input type="number" min="0" step="0.01" value={editForm.price} onChange={(e) => setEditForm({ ...editForm, price: e.target.value })} style={modalInputStyle} />
                            </label>
                            <label style={labelStyle}>Selling Price
                                <input type="number" min="0" step="0.01" value={editForm.selling_price} onChange={(e) => setEditForm({ ...editForm, selling_price: e.target.value })} style={modalInputStyle} />
                            </label>
                            <label style={labelStyle}>Status
                                <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })} style={modalInputStyle}>
                                    <option value="analyzed">Needs Review</option>
                                    <option value="approved">Approved</option>
                                    <option value="rejected">Rejected</option>
                                    <option value="excluded_non_product">Non-Product</option>
                                </select>
                            </label>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
                            <button type="button" onClick={() => setEditing(null)} style={btnStyle('#1e293b', '#cbd5e1')}>Cancel</button>
                            <button type="submit" disabled={busyAction === 'save'} style={btnStyle('#2563eb', '#ffffff')}>
                                {busyAction === 'save' ? 'Saving...' : 'Save Changes'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}

function btnStyle(bg: string, color: string): React.CSSProperties {
    return {
        background: bg, color, border: '1px solid rgba(255,255,255,0.1)',
        borderRadius: '10px', padding: '8px 13px', fontSize: '12px', fontWeight: 700,
        cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px',
    };
}

const inputStyle: React.CSSProperties = {
    background: '#0f172a', color: 'white', border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: '10px', padding: '8px 12px', fontSize: '13px', outline: 'none',
};

const labelStyle: React.CSSProperties = {
    display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: 'rgba(255,255,255,0.7)', fontWeight: 600,
};

const modalInputStyle: React.CSSProperties = {
    background: '#020617', color: 'white', border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: '8px', padding: '9px 11px', fontSize: '13px', outline: 'none',
};
