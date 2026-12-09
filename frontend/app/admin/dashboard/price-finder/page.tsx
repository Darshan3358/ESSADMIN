'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
    TrendingUp, Play, Square, Settings, Search, RefreshCw,
    CheckCircle2, AlertTriangle, ExternalLink, DollarSign, X, Eye
} from 'lucide-react';
import { getFullImageUrl } from '@/lib/api';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001/api';

const STATUS_STYLES: Record<string, { label: string; bg: string; color: string }> = {
    UNVERIFIED: { label: 'Unverified', bg: 'rgba(148,163,184,0.16)', color: '#94a3b8' },
    NEEDS_REVIEW: { label: 'Needs Review', bg: 'rgba(59,130,246,0.18)', color: '#60a5fa' },
    NOT_PROFITABLE: { label: 'Not Profitable', bg: 'rgba(239,68,68,0.2)', color: '#fca5a5' },
    APPROVED: { label: 'Approved', bg: 'rgba(16,185,129,0.18)', color: '#34d399' },
};

function PriceFinderContent() {
    const searchParams = useSearchParams();
    const initialSearch = searchParams.get('search') || '';

    const [products, setProducts] = useState<any[]>([]);
    const [settings, setSettings] = useState<any>(null);
    const [uncheckedCount, setUncheckedCount] = useState(0);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

    const [search, setSearch] = useState(initialSearch);
    const [statusFilter, setStatusFilter] = useState('all');
    const [page, setPage] = useState(1);
    const [pages, setPages] = useState(1);
    const [total, setTotal] = useState(0);

    const [showSettings, setShowSettings] = useState(false);
    const [settingsForm, setSettingsForm] = useState<any>({});
    const [inspecting, setInspecting] = useState<any>(null);
    const [costInput, setCostInput] = useState({ cost: '', currency: 'USD', source: 'Admin Entry', allocatedShipping: '0', otherLandedCosts: '0' });
    const [approvePriceInput, setApprovePriceInput] = useState('');
    const [publishOnApprove, setPublishOnApprove] = useState(true);
    const stopBulkRef = useRef(false);

    const headers = () => ({
        'Content-Type': 'application/json',
        Authorization: `Bearer ${typeof window !== 'undefined' ? sessionStorage.getItem('adminToken') : ''}`,
    });

    const loadProducts = async (targetPage = page) => {
        setLoading(true);
        try {
            const params = new URLSearchParams({
                page: String(targetPage),
                limit: '25',
                status: statusFilter,
                search,
            });
            const res = await fetch(`${API}/admin/price-finder/products?${params}`, { headers: headers() });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Failed to load products');
            setProducts(data.products || []);
            setSettings(data.settings || null);
            setSettingsForm(data.settings || {});
            setUncheckedCount(data.uncheckedCount || 0);
            setPages(data.pagination?.pages || 1);
            setTotal(data.pagination?.total || 0);
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadProducts(1);
        setPage(1);
    }, [statusFilter]);

    const handleResearchOne = async (id: string, forceRefresh = false) => {
        setBusy(id);
        setBanner(null);
        try {
            const res = await fetch(`${API}/admin/price-finder/products/${id}/research`, {
                method: 'POST',
                headers: headers(),
                body: JSON.stringify({ forceRefresh }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Market research failed');
            setProducts((prev) => prev.map((p) => (p._id === id ? data.product : p)));
            if (inspecting?._id === id) setInspecting(data.product);
            setBanner({
                type: 'ok',
                text: data.cached
                    ? 'Loaded cached US market comparables (within 6-hour eBay cache window).'
                    : `Updated market median ($${data.product.market_price_median || 0}) from ${data.product.market_price_comparables_count || 0} EBAY_US listings.`,
            });
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setBusy('');
        }
    };

    const handleBulkResearch = async (forceRefresh = false) => {
        stopBulkRef.current = false;
        setBusy('bulk');
        setBanner(null);
        let totalChecked = 0;
        let totalCached = 0;
        let totalFailed = 0;

        try {
            const ids = products.map((p) => p._id);
            const res = await fetch(`${API}/admin/price-finder/bulk-research`, {
                method: 'POST',
                headers: headers(),
                body: JSON.stringify({ productIds: ids, forceRefresh, batchSize: 10 }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Bulk research failed');
            totalChecked += data.checked || 0;
            totalCached += data.cached || 0;
            totalFailed += data.failed || 0;
            await loadProducts(page);
            setBanner({
                type: totalFailed > 0 && totalChecked === 0 ? 'err' : 'ok',
                text: `Bulk research complete: ${totalChecked} researched, ${totalCached} cached, ${totalFailed} failed.${data.errors?.[0]?.error ? ` (${data.errors[0].error})` : ''}`,
            });
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setBusy('');
        }
    };

    const saveSettings = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy('settings');
        try {
            const res = await fetch(`${API}/admin/price-finder/settings`, {
                method: 'PUT',
                headers: headers(),
                body: JSON.stringify(settingsForm),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Failed to save settings');
            setSettings(data.settings);
            setShowSettings(false);
            setBanner({ type: 'ok', text: 'US Price Finder & margin settings saved.' });
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setBusy('');
        }
    };

    const openInspect = (p: any) => {
        setInspecting(p);
        setCostInput({
            cost: p.supplier_cost_original ? String(p.supplier_cost_original) : (p.price > 0 ? String(p.price) : ''),
            currency: p.supplier_cost_currency || 'USD',
            source: p.supplier_cost_source || 'Admin Entry',
            allocatedShipping: String(p.allocated_shipping_cost || 0),
            otherLandedCosts: String(p.other_landed_costs || 0),
        });
        setApprovePriceInput(String(p.selling_price > 0 ? p.selling_price : (p.recommended_selling_price || '')));
    };

    const handleSaveSupplierCost = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!inspecting) return;
        setBusy('cost');
        try {
            const res = await fetch(`${API}/admin/price-finder/products/${inspecting._id}/supplier-cost`, {
                method: 'PUT',
                headers: headers(),
                body: JSON.stringify({
                    cost: Number(costInput.cost),
                    currency: costInput.currency,
                    source: costInput.source,
                    allocatedShipping: Number(costInput.allocatedShipping) || 0,
                    otherLandedCosts: Number(costInput.otherLandedCosts) || 0,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Failed to save supplier cost');
            setInspecting(data.product);
            setProducts((prev) => prev.map((p) => (p._id === data.product._id ? data.product : p)));
            if (!approvePriceInput || Number(approvePriceInput) <= 0) {
                setApprovePriceInput(String(data.product.recommended_selling_price || ''));
            }
            setBanner({ type: 'ok', text: `Supplier cost saved ($${data.product.price} USD).` });
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setBusy('');
        }
    };

    const handleApprovePrice = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!inspecting) return;
        setBusy('approve');
        try {
            const res = await fetch(`${API}/admin/price-finder/products/${inspecting._id}/approve`, {
                method: 'POST',
                headers: headers(),
                body: JSON.stringify({
                    sellingPrice: Number(approvePriceInput),
                    publish: publishOnApprove,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Approval failed');
            setInspecting(data.product);
            setProducts((prev) => prev.map((p) => (p._id === data.product._id ? data.product : p)));
            setBanner({ type: 'ok', text: `Approved selling price $${data.product.selling_price} USD (Gross profit: $${data.product.profit}).` });
        } catch (err: any) {
            setBanner({ type: 'err', text: err.message });
        } finally {
            setBusy('');
        }
    };

    return (
        <div style={{ padding: '28px', color: 'white', maxWidth: '1480px', margin: '0 auto' }}>
            {/* Header */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px', marginBottom: '20px' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                        <TrendingUp size={24} color="#34d399" />
                        <h1 style={{ fontSize: '24px', fontWeight: 800, margin: 0 }}>AI Product Price Finder (USA • EBAY_US)</h1>
                    </div>
                    <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: '13px', margin: 0 }}>
                        Active US fixed-price listing references (USD) kept strictly separate from actual supplier purchase cost.
                    </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                    <button onClick={() => setShowSettings(true)} style={btn('#1e293b', '#e2e8f0')}>
                        <Settings size={15} /> Pricing & ZIP Settings
                    </button>
                    {busy === 'bulk' ? (
                        <button onClick={() => { stopBulkRef.current = true; }} style={btn('#7f1d1d', '#fecaca')}>
                            <Square size={15} /> Stop
                        </button>
                    ) : (
                        <button onClick={() => handleBulkResearch(false)} disabled={!!busy} style={btn('#059669', '#ffffff')}>
                            <Play size={15} /> Bulk Find Prices ({uncheckedCount} unchecked)
                        </button>
                    )}
                </div>
            </div>

            {/* Credentials Notice */}
            {settings && !settings.ebayConfigured && (
                <div style={{
                    padding: '13px 16px', borderRadius: '12px', marginBottom: '16px',
                    background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)',
                    color: '#fcd34d', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px',
                }}>
                    <AlertTriangle size={18} />
                    <span>Set <code>EBAY_CLIENT_ID</code> and <code>EBAY_CLIENT_SECRET</code> in <code>backend/.env</code> (with <code>EBAY_MARKETPLACE_ID=EBAY_US</code>) to query live eBay US listings.</span>
                </div>
            )}

            {banner && (
                <div style={{
                    padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', fontSize: '13px',
                    background: banner.type === 'ok' ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
                    border: `1px solid ${banner.type === 'ok' ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
                    color: banner.type === 'ok' ? '#6ee7b7' : '#fca5a5',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                    <span>{banner.text}</span>
                    <button onClick={() => setBanner(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}><X size={16} /></button>
                </div>
            )}

            {/* Filters */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '18px', alignItems: 'center' }}>
                <form onSubmit={(e) => { e.preventDefault(); setPage(1); loadProducts(1); }} style={{ display: 'flex', gap: '8px' }}>
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product, brand, model, GTIN..." style={{ ...inp, width: '260px' }} />
                    <button type="submit" style={btn('#1e293b', '#e2e8f0')}><Search size={15} /></button>
                </form>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inp}>
                    <option value="all">All Price Statuses ({total})</option>
                    <option value="UNVERIFIED">Unverified</option>
                    <option value="NEEDS_REVIEW">Needs Review</option>
                    <option value="NOT_PROFITABLE">Not Profitable</option>
                    <option value="APPROVED">Approved</option>
                </select>
            </div>

            {/* Table */}
            <div style={{ overflowX: 'auto', background: 'rgba(15,23,42,0.75)', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.08)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                        <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', textAlign: 'left', color: 'rgba(255,255,255,0.55)', fontSize: '11px', textTransform: 'uppercase' }}>
                            <th style={th}>Product Image</th>
                            <th style={th}>Product Name</th>
                            <th style={th}>Actual Cost (USD)</th>
                            <th style={th}>Market Median (USD)</th>
                            <th style={th}>Recommended Selling Price (USD)</th>
                            <th style={th}>Expected Gross Profit (USD)</th>
                            <th style={th}>Price Status</th>
                            <th style={th}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: 'rgba(255,255,255,0.45)' }}>Loading products...</td></tr>
                        ) : products.length === 0 ? (
                            <tr><td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: 'rgba(255,255,255,0.45)' }}>No products found.</td></tr>
                        ) : products.map((p) => {
                            const st = STATUS_STYLES[p.price_review_status || 'UNVERIFIED'] || STATUS_STYLES.UNVERIFIED;
                            const costMissing = !p.supplier_cost_status || p.supplier_cost_status === 'MISSING' || !(p.price > 0);
                            const imgSrc = getFullImageUrl(p.image);
                            return (
                                <tr key={p._id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                                    <td style={td}>
                                        <img src={imgSrc} alt={p.name} style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px', background: '#0f172a' }} />
                                    </td>
                                    <td style={{ ...td, maxWidth: '280px' }}>
                                        <div style={{ fontWeight: 700, marginBottom: '2px' }}>{p.name}</div>
                                        <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)' }}>
                                            {p.category}{p.brand ? ` • ${p.brand}` : ''}{p.model_number ? ` • ${p.model_number}` : ''}
                                        </div>
                                        {p.price_warning && <div style={{ fontSize: '11px', color: '#fca5a5', marginTop: '2px' }}>{p.price_warning}</div>}
                                    </td>
                                    <td style={td}>
                                        {costMissing ? (
                                            <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'rgba(245,158,11,0.16)', color: '#fbbf24', fontSize: '11px', fontWeight: 700 }}>MISSING</span>
                                        ) : (
                                            <div>
                                                <div style={{ fontWeight: 700, color: '#f87171' }}>${Number(p.price).toFixed(2)}</div>
                                                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)' }}>{p.supplier_cost_source || 'Verified'}</div>
                                            </div>
                                        )}
                                    </td>
                                    <td style={td}>
                                        {p.market_price_median > 0 ? (
                                            <div>
                                                <div style={{ fontWeight: 700, color: '#60a5fa' }}>${Number(p.market_price_median).toFixed(2)}</div>
                                                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)' }}>
                                                    ${p.market_price_min}–${p.market_price_max} ({p.market_price_comparables_count} listings • {p.price_confidence}% conf)
                                                </div>
                                            </div>
                                        ) : <span style={{ color: 'rgba(255,255,255,0.35)' }}>Not checked</span>}
                                    </td>
                                    <td style={td}>
                                        <div style={{ fontWeight: 700, color: '#34d399' }}>
                                            ${Number(p.selling_price > 0 ? p.selling_price : (p.recommended_selling_price || 0)).toFixed(2)}
                                        </div>
                                        {p.minimum_viable_selling_price > 0 && (
                                            <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.45)' }}>Min viable: ${p.minimum_viable_selling_price}</div>
                                        )}
                                    </td>
                                    <td style={td}>
                                        <div style={{ fontWeight: 700, color: p.profit > 0 ? '#fbbf24' : '#94a3b8' }}>
                                            ${Number(p.profit || 0).toFixed(2)}
                                        </div>
                                    </td>
                                    <td style={td}>
                                        <span style={{ padding: '4px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 700, background: st.bg, color: st.color }}>
                                            {st.label}
                                        </span>
                                    </td>
                                    <td style={td}>
                                        <div style={{ display: 'flex', gap: '6px' }}>
                                            <button onClick={() => handleResearchOne(p._id, Boolean(p.market_price_checked_at))} disabled={busy === p._id} style={btn('#1e293b', '#60a5fa')} title="Find Market Price">
                                                <RefreshCw size={14} /> {busy === p._id ? '...' : 'Find Price'}
                                            </button>
                                            <button onClick={() => openInspect(p)} style={btn('#1e293b', '#e2e8f0')} title="Inspect & Approve">
                                                <Eye size={14} /> Review
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {pages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', marginTop: '20px' }}>
                    <button disabled={page <= 1} onClick={() => { const np = page - 1; setPage(np); loadProducts(np); }} style={btn('#1e293b', '#e2e8f0')}>Prev</button>
                    <span style={{ alignSelf: 'center', fontSize: '13px', color: 'rgba(255,255,255,0.6)' }}>Page {page} of {pages}</span>
                    <button disabled={page >= pages} onClick={() => { const np = page + 1; setPage(np); loadProducts(np); }} style={btn('#1e293b', '#e2e8f0')}>Next</button>
                </div>
            )}

            {/* Settings Modal */}
            {showSettings && (
                <div style={modalBackdrop}>
                    <form onSubmit={saveSettings} style={modalCard}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>USA Pricing & eBay Settings</h2>
                            <button type="button" onClick={() => setShowSettings(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}><X size={20} /></button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <label style={lbl}>US Destination ZIP
                                <input value={settingsForm.destinationZip || ''} onChange={(e) => setSettingsForm({ ...settingsForm, destinationZip: e.target.value })} style={modalInp} />
                            </label>
                            <label style={lbl}>Target Profit Margin (%)
                                <input type="number" step="0.1" value={settingsForm.targetProfitMarginPct ?? 25} onChange={(e) => setSettingsForm({ ...settingsForm, targetProfitMarginPct: Number(e.target.value) })} style={modalInp} />
                            </label>
                            <label style={lbl}>Marketplace / Payment Fee (%)
                                <input type="number" step="0.1" value={settingsForm.marketplaceFeePct ?? 13} onChange={(e) => setSettingsForm({ ...settingsForm, marketplaceFeePct: Number(e.target.value) })} style={modalInp} />
                            </label>
                            <label style={lbl}>Default Shipping Cost (USD)
                                <input type="number" step="0.01" value={settingsForm.shippingCost ?? 0} onChange={(e) => setSettingsForm({ ...settingsForm, shippingCost: Number(e.target.value) })} style={modalInp} />
                            </label>
                            <label style={lbl}>Packaging Cost (USD)
                                <input type="number" step="0.01" value={settingsForm.packagingCost ?? 0} onChange={(e) => setSettingsForm({ ...settingsForm, packagingCost: Number(e.target.value) })} style={modalInp} />
                            </label>
                            <label style={lbl}>Additional Fixed Costs (USD)
                                <input type="number" step="0.01" value={settingsForm.additionalFixedCosts ?? 0} onChange={(e) => setSettingsForm({ ...settingsForm, additionalFixedCosts: Number(e.target.value) })} style={modalInp} />
                            </label>
                            <label style={lbl}>Competitor Strategy
                                <select value={settingsForm.pricingStrategy || 'match_median'} onChange={(e) => setSettingsForm({ ...settingsForm, pricingStrategy: e.target.value })} style={modalInp}>
                                    <option value="match_median">Match Market Median</option>
                                    <option value="undercut_median">Undercut Market Median</option>
                                    <option value="custom">Custom</option>
                                </select>
                            </label>
                            <label style={lbl}>Undercut Amount (USD)
                                <input type="number" step="0.01" value={settingsForm.undercutAmountUsd ?? 1} onChange={(e) => setSettingsForm({ ...settingsForm, undercutAmountUsd: Number(e.target.value) })} style={modalInp} />
                            </label>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
                            <button type="button" onClick={() => setShowSettings(false)} style={btn('#1e293b', '#cbd5e1')}>Cancel</button>
                            <button type="submit" disabled={busy === 'settings'} style={btn('#2563eb', '#ffffff')}>Save Settings</button>
                        </div>
                    </form>
                </div>
            )}

            {/* Inspect & Approve Modal */}
            {inspecting && (
                <div style={modalBackdrop}>
                    <div style={{ ...modalCard, maxWidth: '860px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>{inspecting.name}</h2>
                            <button onClick={() => setInspecting(null)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}><X size={20} /></button>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                            {/* Supplier Cost Entry */}
                            <form onSubmit={handleSaveSupplierCost} style={{ background: '#020617', padding: '14px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ fontWeight: 700, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <DollarSign size={16} color="#fbbf24" /> Actual Supplier Cost
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '8px' }}>
                                    <input type="number" step="0.01" min="0.01" required placeholder="Supplier Cost" value={costInput.cost} onChange={(e) => setCostInput({ ...costInput, cost: e.target.value })} style={modalInp} />
                                    <select value={costInput.currency} onChange={(e) => setCostInput({ ...costInput, currency: e.target.value })} style={modalInp}>
                                        {Object.keys(settings?.exchangeRates || { USD: 1 }).map((c) => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                </div>
                                <input placeholder="Source (Invoice / Feed / Admin)" value={costInput.source} onChange={(e) => setCostInput({ ...costInput, source: e.target.value })} style={modalInp} />
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                    <input type="number" step="0.01" placeholder="Alloc. Shipping" value={costInput.allocatedShipping} onChange={(e) => setCostInput({ ...costInput, allocatedShipping: e.target.value })} style={modalInp} />
                                    <input type="number" step="0.01" placeholder="Other Landed" value={costInput.otherLandedCosts} onChange={(e) => setCostInput({ ...costInput, otherLandedCosts: e.target.value })} style={modalInp} />
                                </div>
                                <button type="submit" disabled={busy === 'cost'} style={btn('#d97706', '#ffffff')}>Save Supplier Cost (USD)</button>
                            </form>

                            {/* Approve Selling Price */}
                            <form onSubmit={handleApprovePrice} style={{ background: '#020617', padding: '14px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ fontWeight: 700, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <CheckCircle2 size={16} color="#34d399" /> Approve Selling Price (USD)
                                </div>
                                <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.6)' }}>
                                    Market Median: <strong>${inspecting.market_price_median || 0}</strong> | Min Viable: <strong>${inspecting.minimum_viable_selling_price || 0}</strong>
                                </div>
                                <input type="number" step="0.01" min="0.01" required placeholder="Selling Price USD" value={approvePriceInput} onChange={(e) => setApprovePriceInput(e.target.value)} style={modalInp} />
                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'rgba(255,255,255,0.7)' }}>
                                    <input type="checkbox" checked={publishOnApprove} onChange={(e) => setPublishOnApprove(e.target.checked)} />
                                    Publish product (set status active) on approval
                                </label>
                                <button type="submit" disabled={busy === 'approve'} style={btn('#059669', '#ffffff')}>Approve & Save Selling Price</button>
                            </form>
                        </div>

                        {/* Comparable eBay US Listings */}
                        <div>
                            <div style={{ fontWeight: 700, fontSize: '14px', marginBottom: '8px' }}>
                                Comparable Active EBAY_US Listings ({inspecting.market_comparables?.length || 0}) — Reference Only
                            </div>
                            <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {(inspecting.market_comparables || []).length === 0 ? (
                                    <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.45)' }}>No comparable listings fetched yet. Click Find Price to query eBay Browse API.</div>
                                ) : inspecting.market_comparables.map((c: any, idx: number) => (
                                    <a key={idx} href={c.itemWebUrl} target="_blank" rel="noreferrer" style={{
                                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px',
                                        padding: '8px 10px', background: '#020617', borderRadius: '8px',
                                        border: '1px solid rgba(255,255,255,0.06)', color: 'white', textDecoration: 'none', fontSize: '12px',
                                    }}>
                                        <span style={{ flex: 1 }}>{c.title} <span style={{ color: '#94a3b8' }}>({c.condition})</span></span>
                                        <span style={{ fontWeight: 700, color: '#60a5fa' }}>${c.totalCost} (${c.price} + ${c.shippingCost} ship)</span>
                                        <ExternalLink size={14} color="#94a3b8" />
                                    </a>
                                ))}
                            </div>
                        </div>

                        {/* Market Price History */}
                        {(inspecting.market_price_history?.length || 0) > 0 && (
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '6px' }}>Market Price History</div>
                                <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.6)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    {inspecting.market_price_history.slice(0, 5).map((h: any, i: number) => (
                                        <div key={i}>
                                            {new Date(h.checkedAt).toLocaleString()} — Median ${h.medianPrice} (${h.minPrice}–${h.maxPrice}, {h.comparablesCount} listings, {h.confidence}% conf)
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export default function PriceFinderPage() {
    return (
        <Suspense fallback={<div style={{ padding: '40px', color: 'rgba(255,255,255,0.5)' }}>Loading Price Finder...</div>}>
            <PriceFinderContent />
        </Suspense>
    );
}

function btn(bg: string, color: string): React.CSSProperties {
    return {
        background: bg, color, border: '1px solid rgba(255,255,255,0.1)', borderRadius: '10px',
        padding: '8px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
        display: 'inline-flex', alignItems: 'center', gap: '6px',
    };
}
const th: React.CSSProperties = { padding: '12px 14px' };
const td: React.CSSProperties = { padding: '12px 14px', verticalAlign: 'middle' };
const inp: React.CSSProperties = { background: '#0f172a', color: 'white', border: '1px solid rgba(255,255,255,0.14)', borderRadius: '10px', padding: '8px 12px', fontSize: '13px', outline: 'none' };
const lbl: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: 'rgba(255,255,255,0.7)', fontWeight: 600 };
const modalInp: React.CSSProperties = { background: '#0f172a', color: 'white', border: '1px solid rgba(255,255,255,0.14)', borderRadius: '8px', padding: '8px 10px', fontSize: '13px', outline: 'none' };
const modalBackdrop: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' };
const modalCard: React.CSSProperties = { width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', background: '#0f172a', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '16px', padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' };
