// ==========================================
// AI Briefing Auto-Integration (data.json -> ai_briefing)
// ==========================================

const BRIEFING_TABS = ['labor', 'liquidity', 'inflation', 'rates', 'credit', 'valuation', 'commodities', 'crypto'];

const TONE_STYLES = {
    good: {
        badge: 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25',
        dot: 'w-1.5 h-1.5 rounded-full bg-emerald-400',
        score: 'text-2xl font-bold text-emerald-300 tabular-nums'
    },
    warn: {
        badge: 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/25',
        dot: 'w-1.5 h-1.5 rounded-full bg-amber-400',
        score: 'text-2xl font-bold text-amber-300 tabular-nums'
    },
    bad: {
        badge: 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-400/25',
        dot: 'w-1.5 h-1.5 rounded-full bg-rose-400',
        score: 'text-2xl font-bold text-rose-400 tabular-nums'
    },
    info: {
        badge: 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/15 text-sky-300 border border-blue-400/25',
        dot: 'w-1.5 h-1.5 rounded-full bg-sky-400',
        score: 'text-2xl font-bold text-sky-300 tabular-nums'
    }
};

function resolveTone(rawTone) {
    if (!rawTone || typeof rawTone !== 'string') return null;
    const key = rawTone.trim().toLowerCase();
    if (['good', 'emerald', 'green', 'positive', 'safe', 'low', 'bullish', 'stable', '안정', '양호'].includes(key)) {
        return TONE_STYLES.good;
    }
    if (['warn', 'warning', 'amber', 'yellow', 'neutral', 'caution', 'moderate', 'medium', '주의', '경계', '중립'].includes(key)) {
        return TONE_STYLES.warn;
    }
    if (['bad', 'rose', 'red', 'danger', 'risk', 'critical', 'high', 'negative', 'bearish', '위험', '긴축'].includes(key)) {
        return TONE_STYLES.bad;
    }
    if (['info', 'sky', 'blue', 'indigo'].includes(key)) {
        return TONE_STYLES.info;
    }
    return null;
}

function clampPercent(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    return Math.min(100, Math.max(0, num));
}

function pickFirstString(obj, keys) {
    for (const key of keys) {
        const val = obj[key];
        if (typeof val === 'string' && val.trim().length > 0) {
            return val.trim();
        }
    }
    return null;
}

function pickFirstNumber(obj, keys) {
    for (const key of keys) {
        if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
            const num = Number(obj[key]);
            if (Number.isFinite(num)) return num;
        }
    }
    return null;
}

function updateScoreElement(scoreEl, scoreNum, scoreText, toneStyle) {
    if (!scoreEl) return;
    if (toneStyle) {
        scoreEl.className = toneStyle.score;
    }

    if (scoreText !== null) {
        scoreEl.textContent = scoreText;
        return;
    }

    if (scoreNum !== null) {
        scoreEl.textContent = '';
        scoreEl.appendChild(document.createTextNode(`${Math.round(scoreNum)} `));
        const unitSpan = document.createElement('span');
        unitSpan.className = 'text-xs font-normal text-slate-500';
        unitSpan.textContent = '/ 100';
        scoreEl.appendChild(unitSpan);
    }
}

function setAiMetaBadge(elId, dateText) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (dateText) {
        el.textContent = `AI 자동 진단 · ${dateText}`;
        el.classList.remove('hidden');
    } else {
        el.textContent = 'AI 자동 진단';
        el.classList.remove('hidden');
    }
}

function applyLaborPoints(entry, toneStyle, generatedDate) {
    let updated = false;

    const badgeText = pickFirstString(entry, ['badge', 'status', 'label', 'regime']);
    const cardBadgeEl = document.getElementById('ai-labor-card-badge');
    const cardDotEl = document.getElementById('ai-labor-card-badge-dot');
    const cardTextEl = document.getElementById('ai-labor-card-badge-text');
    if (badgeText !== null && cardTextEl) {
        cardTextEl.textContent = badgeText;
        updated = true;
    }
    if (toneStyle) {
        if (cardBadgeEl) cardBadgeEl.className = toneStyle.badge;
        if (cardDotEl) cardDotEl.className = toneStyle.dot;
        updated = true;
    }

    const points = Array.isArray(entry.points) ? entry.points : [];
    points.slice(0, 3).forEach((pt, idx) => {
        if (!pt || typeof pt !== 'object') return;
        const num = idx + 1;
        const ptTitle = pickFirstString(pt, ['title', 'headline']);
        const ptBody = pickFirstString(pt, ['body', 'summary', 'description', 'text']);
        const titleEl = document.getElementById(`ai-labor-point-${num}-title`);
        const bodyEl = document.getElementById(`ai-labor-point-${num}-body`);
        if (ptTitle !== null && titleEl) {
            titleEl.textContent = ptTitle;
            updated = true;
        }
        if (ptBody !== null && bodyEl) {
            bodyEl.textContent = ptBody;
            updated = true;
        }
    });

    if (updated) {
        setAiMetaBadge('ai-meta-labor-card', generatedDate);
    }

    return updated;
}

function applyTabBriefing(tab, entry, generatedDate) {
    if (!entry || typeof entry !== 'object') return false;

    const badgeText = pickFirstString(entry, ['badge', 'status', 'label', 'regime']);
    const toneRaw = pickFirstString(entry, ['tone', 'color', 'level', 'severity', 'badge_tone']);
    let titleText = pickFirstString(entry, ['headline', 'title']);
    let summaryText = pickFirstString(entry, ['summary', 'description', 'body', 'text']);
    const scoreLabelText = pickFirstString(entry, ['score_label', 'scoreLabel', 'metric_label']);
    const scoreText = pickFirstString(entry, ['score_text', 'scoreText', 'display_score']);
    const rawScore = pickFirstNumber(entry, ['score', 'gauge', 'percent', 'value']);
    const rawGauge = pickFirstNumber(entry, ['gauge', 'gauge_pct', 'percent', 'score']);

    const toneStyle = resolveTone(toneRaw);
    let updated = false;

    // Labor tab supports 3-point core diagnosis card alongside top banner
    if (tab === 'labor') {
        if (applyLaborPoints(entry, toneStyle, generatedDate)) {
            updated = true;
        }
        const firstPoint = Array.isArray(entry.points) && entry.points[0] && typeof entry.points[0] === 'object'
            ? entry.points[0]
            : null;
        if (titleText === null && firstPoint) {
            titleText = pickFirstString(firstPoint, ['title', 'headline']);
        }
        if (summaryText === null && firstPoint) {
            summaryText = pickFirstString(firstPoint, ['body', 'summary', 'description', 'text']);
        }
    }

    const badgeEl = document.getElementById(`ai-badge-${tab}`);
    const badgeDotEl = document.getElementById(`ai-badge-dot-${tab}`);
    const badgeTextEl = document.getElementById(`ai-badge-text-${tab}`);
    if (badgeText !== null && badgeTextEl) {
        badgeTextEl.textContent = badgeText;
        updated = true;
    }
    if (toneStyle) {
        if (badgeEl) badgeEl.className = toneStyle.badge;
        if (badgeDotEl) badgeDotEl.className = toneStyle.dot;
        updated = true;
    }

    const titleEl = document.getElementById(`ai-title-${tab}`);
    if (titleText !== null && titleEl) {
        titleEl.textContent = titleText;
        updated = true;
    }

    const summaryEl = document.getElementById(`ai-summary-${tab}`);
    if (summaryText !== null && summaryEl) {
        summaryEl.textContent = summaryText;
        updated = true;
    }

    const scoreLabelEl = document.getElementById(`ai-score-label-${tab}`);
    if (scoreLabelText !== null && scoreLabelEl) {
        scoreLabelEl.textContent = scoreLabelText;
        updated = true;
    }

    const scoreEl = document.getElementById(`ai-score-${tab}`);
    const clampedScore = rawScore !== null ? clampPercent(rawScore) : null;
    if (scoreEl && (scoreText !== null || clampedScore !== null)) {
        updateScoreElement(scoreEl, clampedScore, scoreText, toneStyle);
        updated = true;
    }

    if (tab === 'rates' && clampedScore !== null) {
        const ratesCardScore = document.getElementById('ai-rates-card-score');
        if (ratesCardScore) {
            ratesCardScore.textContent = `스코어 ${Math.round(clampedScore)}/100`;
        }
    }

    const gaugeEl = document.getElementById(`ai-gauge-${tab}`);
    const clampedGauge = rawGauge !== null ? clampPercent(rawGauge) : clampedScore;
    if (gaugeEl && clampedGauge !== null) {
        gaugeEl.style.width = `${clampedGauge}%`;
        updated = true;
    }

    if (updated) {
        setAiMetaBadge(`ai-meta-${tab}`, generatedDate);
    }

    return updated;
}

/**
 * Applies `data.json`'s `ai_briefing` object across all 5 tab diagnosis banners.
 * If `ai_briefing` or a tab entry is absent, keeps existing default HTML copy intact.
 */
export function applyAiBriefing(aiBriefing) {
    if (!aiBriefing || typeof aiBriefing !== 'object') {
        return { applied: false, updatedTabs: [] };
    }

    const rawDate = pickFirstString(aiBriefing, ['generated_at', 'updated_at', 'date']);
    const generatedDate = rawDate ? rawDate.slice(0, 10) : null;

    const source = (aiBriefing.tabs && typeof aiBriefing.tabs === 'object')
        ? aiBriefing.tabs
        : (aiBriefing.sections && typeof aiBriefing.sections === 'object')
            ? aiBriefing.sections
            : aiBriefing;

    const updatedTabs = [];
    BRIEFING_TABS.forEach(tab => {
        if (applyTabBriefing(tab, source[tab], generatedDate)) {
            updatedTabs.push(tab);
        }
    });

    return {
        applied: updatedTabs.length > 0,
        generatedAt: generatedDate,
        updatedTabs
    };
}
