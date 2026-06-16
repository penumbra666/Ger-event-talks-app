/* ==========================================================================
   BigQuery Release Notes Hub - Main Logic
   ========================================================================== */

// Application State
let state = {
    allReleases: [],      // Flattened list of individual update items
    filteredReleases: [], // Filtered list based on search and type
    selectedRelease: null, // The currently selected release for Tweeting
    activeTypeFilter: 'all',
    searchQuery: '',
    lastSyncTime: null
};

// Twitter Intent URL Character limits
const X_MAX_CHARS = 280;
const X_URL_CHAR_WEIGHT = 23; // X handles URLs as 23 characters

// DOM Elements
const DOM = {
    refreshBtn: document.getElementById('refresh-btn'),
    lastSyncTime: document.getElementById('last-sync-time'),
    statTotalCount: document.getElementById('stat-total-count'),
    statFeaturesCount: document.getElementById('stat-features-count'),
    statIssuesCount: document.getElementById('stat-issues-count'),
    searchInput: document.getElementById('search-input'),
    clearSearchBtn: document.getElementById('clear-search-btn'),
    filterChips: document.getElementById('filter-chips'),
    loadingState: document.getElementById('loading-state'),
    errorState: document.getElementById('error-state'),
    errorMessage: document.getElementById('error-message'),
    retryBtn: document.getElementById('retry-btn'),
    emptyState: document.getElementById('empty-state'),
    releaseNotesGrid: document.getElementById('release-notes-grid'),
    
    // Tweet Drawer Elements
    tweetDrawer: document.getElementById('tweet-drawer'),
    drawerOverlay: document.getElementById('drawer-overlay'),
    closeDrawerBtn: document.getElementById('close-drawer-btn'),
    previewDate: document.getElementById('preview-date'),
    previewType: document.getElementById('preview-type'),
    previewText: document.getElementById('preview-text'),
    tweetTextarea: document.getElementById('tweet-textarea'),
    charProgress: document.getElementById('char-progress'),
    charCount: document.getElementById('char-count'),
    sendTweetBtn: document.getElementById('send-tweet-btn'),
    hashtagChips: document.querySelectorAll('.hashtag-suggestions .tag-chip')
};

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();
    fetchReleaseNotes(false);
    initProgressRing();
});

// Setup Event Listeners
function setupEventListeners() {
    DOM.refreshBtn.addEventListener('click', () => fetchReleaseNotes(true));
    DOM.retryBtn.addEventListener('click', () => fetchReleaseNotes(true));
    
    // Search behavior
    DOM.searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value.trim().toLowerCase();
        DOM.clearSearchBtn.style.display = state.searchQuery ? 'block' : 'none';
        applyFiltersAndRender();
    });
    
    DOM.clearSearchBtn.addEventListener('click', () => {
        DOM.searchInput.value = '';
        state.searchQuery = '';
        DOM.clearSearchBtn.style.display = 'none';
        applyFiltersAndRender();
    });
    
    // Filter chips
    DOM.filterChips.addEventListener('click', (e) => {
        if (e.target.classList.contains('chip')) {
            // Update active chip UI
            DOM.filterChips.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            e.target.classList.add('active');
            
            // Update state
            state.activeTypeFilter = e.target.dataset.type;
            applyFiltersAndRender();
        }
    });
    
    // Drawer Closing
    DOM.closeDrawerBtn.addEventListener('click', closeTweetDrawer);
    DOM.drawerOverlay.addEventListener('click', closeTweetDrawer);
    
    // Tweet Input
    DOM.tweetTextarea.addEventListener('input', handleTweetInput);
    
    // Hashtags
    DOM.hashtagChips.forEach(chip => {
        chip.addEventListener('click', () => {
            toggleHashtag(chip.dataset.tag, chip);
        });
    });
    
    // Post on X
    DOM.sendTweetBtn.addEventListener('click', executeTweetIntent);
}

// Fetch Release Notes
async function fetchReleaseNotes(forceRefresh = false) {
    showLoading(true);
    
    // Spin icon
    const refreshIcon = DOM.refreshBtn.querySelector('.spinner-icon');
    if (refreshIcon) refreshIcon.classList.add('spinning');
    DOM.refreshBtn.disabled = true;

    const url = `/api/releases${forceRefresh ? '?refresh=true' : ''}`;
    
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const result = await response.json();
        
        if (result.success) {
            state.lastSyncTime = new Date(result.last_fetched * 1000);
            updateSyncTimeUI();
            
            // Flatten feed entries into separate release items
            state.allReleases = parseAndFlattenEntries(result.entries);
            
            // Render UI
            updateStats();
            applyFiltersAndRender();
            showError(null);
        } else {
            throw new Error(result.error || "Unknown server error");
        }
    } catch (err) {
        console.error("Failed to load release notes:", err);
        showError(err.message);
    } finally {
        showLoading(false);
        if (refreshIcon) refreshIcon.classList.remove('spinning');
        DOM.refreshBtn.disabled = false;
    }
}

// Parse feed entries into individual atomic updates
function parseAndFlattenEntries(entries) {
    const flattened = [];
    let itemIdCounter = 0;
    
    entries.forEach(entry => {
        const dateStr = entry.title; // e.g. "June 15, 2026"
        const entryLink = entry.link;
        const rawHtml = entry.summary;
        
        // Parse summary HTML using native DOMParser
        const parser = new DOMParser();
        const doc = parser.parseFromString(rawHtml, 'text/html');
        
        let currentType = 'Other';
        let currentContentNodes = [];
        
        // Helper to save parsed item
        const saveCurrentItem = () => {
            if (currentContentNodes.length > 0) {
                // Construct HTML from accumulated nodes
                const wrapper = document.createElement('div');
                currentContentNodes.forEach(node => wrapper.appendChild(node.cloneNode(true)));
                
                // Get clean plain text version for default Tweets
                const plainText = wrapper.textContent.trim().replace(/\s+/g, ' ');
                
                // Normalize type name
                let normalizedType = 'Other';
                const typeLower = currentType.toLowerCase();
                if (typeLower.includes('feature')) normalizedType = 'Feature';
                else if (typeLower.includes('change')) normalizedType = 'Changed';
                else if (typeLower.includes('issue')) normalizedType = 'Issue';
                else if (typeLower.includes('deprecat')) normalizedType = 'Deprecated';
                
                flattened.push({
                    id: `release-item-${itemIdCounter++}`,
                    date: dateStr,
                    rawDate: entry.updated,
                    type: normalizedType,
                    originalType: currentType,
                    html: wrapper.innerHTML,
                    text: plainText,
                    link: entryLink
                });
                
                currentContentNodes = [];
            }
        };
        
        // Iterate children
        Array.from(doc.body.childNodes).forEach(node => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.tagName === 'H3') {
                    // Save previous item before starting next section
                    saveCurrentItem();
                    currentType = node.textContent.trim();
                } else {
                    currentContentNodes.push(node);
                }
            } else if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '') {
                // Capture stray text nodes
                const p = document.createElement('p');
                p.textContent = node.textContent;
                currentContentNodes.push(p);
            }
        });
        
        // Save final item
        saveCurrentItem();
    });
    
    // Sort flattened items by date (newest first)
    flattened.sort((a, b) => {
        const dateA = new Date(a.rawDate || a.date);
        const dateB = new Date(b.rawDate || b.date);
        return dateB - dateA;
    });
    
    return flattened;
}

// Update Sync Time UI
function updateSyncTimeUI() {
    if (state.lastSyncTime) {
        const hours = state.lastSyncTime.getHours().toString().padStart(2, '0');
        const minutes = state.lastSyncTime.getMinutes().toString().padStart(2, '0');
        const seconds = state.lastSyncTime.getSeconds().toString().padStart(2, '0');
        DOM.lastSyncTime.textContent = `Sync: Today at ${hours}:${minutes}:${seconds}`;
    }
}

// Update Dashboard Stats
function updateStats() {
    const total = state.allReleases.length;
    const features = state.allReleases.filter(r => r.type === 'Feature').length;
    const issues = state.allReleases.filter(r => r.type === 'Issue' || r.type === 'Deprecated').length;
    
    DOM.statTotalCount.textContent = total;
    DOM.statFeaturesCount.textContent = features;
    DOM.statIssuesCount.textContent = issues;
}

// Filters and Renders cards
function applyFiltersAndRender() {
    state.filteredReleases = state.allReleases.filter(item => {
        // Apply Type Filter
        if (state.activeTypeFilter !== 'all' && item.type !== state.activeTypeFilter) {
            return false;
        }
        
        // Apply Search Query
        if (state.searchQuery) {
            const inText = item.text.toLowerCase().includes(state.searchQuery);
            const inType = item.type.toLowerCase().includes(state.searchQuery);
            const inDate = item.date.toLowerCase().includes(state.searchQuery);
            return inText || inType || inDate;
        }
        
        return true;
    });
    
    renderCards();
}

// Renders the Grid cards
function renderCards() {
    DOM.releaseNotesGrid.innerHTML = '';
    
    if (state.filteredReleases.length === 0) {
        DOM.emptyState.style.display = 'flex';
        DOM.releaseNotesGrid.style.display = 'none';
        return;
    }
    
    DOM.emptyState.style.display = 'none';
    DOM.releaseNotesGrid.style.display = 'grid';
    
    state.filteredReleases.forEach(item => {
        const card = document.createElement('div');
        card.className = 'note-card';
        if (state.selectedRelease && state.selectedRelease.id === item.id) {
            card.classList.add('selected');
        }
        
        // Assign visual accent variables based on type
        let badgeClass = 'badge-other';
        let accentColor = 'var(--color-other)';
        
        if (item.type === 'Feature') {
            badgeClass = 'badge-feature';
            accentColor = 'var(--color-feature)';
        } else if (item.type === 'Changed') {
            badgeClass = 'badge-changed';
            accentColor = 'var(--color-changed)';
        } else if (item.type === 'Issue') {
            badgeClass = 'badge-issue';
            accentColor = 'var(--color-issue)';
        } else if (item.type === 'Deprecated') {
            badgeClass = 'badge-deprecated';
            accentColor = 'var(--color-deprecated)';
        }
        
        card.style.setProperty('--card-accent', accentColor);
        
        card.innerHTML = `
            <div class="card-header-row">
                <span class="card-date">${item.date}</span>
                <span class="badge ${badgeClass}">${item.originalType}</span>
            </div>
            <div class="card-body">
                ${item.html}
            </div>
            <div class="card-footer-row">
                <span class="action-indicator">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path>
                    </svg>
                    <span>Select to Tweet</span>
                </span>
            </div>
        `;
        
        card.addEventListener('click', () => selectReleaseForTweet(item, card));
        DOM.releaseNotesGrid.appendChild(card);
    });
}

// Select update & open Composer Drawer
function selectReleaseForTweet(item, cardElement) {
    state.selectedRelease = item;
    
    // Highlight active card
    document.querySelectorAll('.note-card').forEach(c => c.classList.remove('selected'));
    cardElement.classList.add('selected');
    
    // Populate drawer values
    DOM.previewDate.textContent = item.date;
    DOM.previewType.textContent = item.originalType;
    DOM.previewType.className = `badge badge-${item.type.toLowerCase()}`;
    DOM.previewText.innerHTML = item.html;
    
    // Prepare tweet templates
    // Standard format: BigQuery [Type] (Date): Description snippet... URL
    const typeLabel = item.originalType;
    const dateLabel = item.date;
    const itemUrl = item.link;
    
    // Calculate space for description text
    // "BigQuery Feature (June 15, 2026): " + " " + itemUrl
    const prefix = `BigQuery ${typeLabel} (${dateLabel}): `;
    const suffix = ` ${itemUrl}`;
    
    // Calculate allowed character length for the description text block
    // X counts any URL as X_URL_CHAR_WEIGHT chars
    const occupiedChars = prefix.length + X_URL_CHAR_WEIGHT + 1; // +1 space
    const maxDescChars = X_MAX_CHARS - occupiedChars;
    
    let description = item.text;
    if (description.length > maxDescChars) {
        description = description.substring(0, maxDescChars - 3) + '...';
    }
    
    const defaultTweetText = `${prefix}${description}${suffix}`;
    
    // Reset hashtags chips in UI
    DOM.hashtagChips.forEach(chip => chip.classList.remove('active'));
    
    DOM.tweetTextarea.value = defaultTweetText;
    
    // Update character counters
    updateCharCounter();
    
    // Open drawer
    DOM.tweetDrawer.classList.add('active');
}

// Close Tweet Drawer
function closeTweetDrawer() {
    DOM.tweetDrawer.classList.remove('active');
    state.selectedRelease = null;
    
    // Remove card selection highlight
    document.querySelectorAll('.note-card').forEach(c => c.classList.remove('selected'));
}

// Progress Ring Character Counter Logic
let ringCircumference = 0;
function initProgressRing() {
    const circle = DOM.charProgress;
    const radius = circle.r.baseVal.value;
    ringCircumference = radius * 2 * Math.PI;
    
    circle.style.strokeDasharray = `${ringCircumference} ${ringCircumference}`;
    circle.style.strokeDashoffset = ringCircumference;
}

function setProgress(percent) {
    const circle = DOM.charProgress;
    const offset = ringCircumference - (percent / 100) * ringCircumference;
    circle.style.strokeDashoffset = offset;
}

// Update Character count & circular progress
function updateCharCounter() {
    const text = DOM.tweetTextarea.value;
    const length = calculateXLength(text);
    const charsRemaining = X_MAX_CHARS - length;
    
    DOM.charCount.textContent = charsRemaining;
    
    // Color indicators
    DOM.charCount.className = '';
    const progressPercent = Math.min(100, (length / X_MAX_CHARS) * 100);
    setProgress(progressPercent);
    
    if (charsRemaining <= 0) {
        DOM.charCount.classList.add('error');
        DOM.charProgress.style.stroke = 'var(--color-issue)';
        DOM.sendTweetBtn.disabled = true;
    } else if (charsRemaining <= 40) {
        DOM.charCount.classList.add('warning');
        DOM.charProgress.style.stroke = 'var(--color-deprecated)';
        DOM.sendTweetBtn.disabled = false;
    } else {
        DOM.charProgress.style.stroke = 'var(--primary)';
        DOM.sendTweetBtn.disabled = false;
    }
}

// Handles text input changes
function handleTweetInput() {
    updateCharCounter();
    
    // Check hashtags in textarea and sync active state of chips
    const text = DOM.tweetTextarea.value;
    DOM.hashtagChips.forEach(chip => {
        const tag = chip.dataset.tag;
        if (text.includes(tag)) {
            chip.classList.add('active');
        } else {
            chip.classList.remove('active');
        }
    });
}

// Toggle Hashtags
function toggleHashtag(tag, chipElement) {
    let text = DOM.tweetTextarea.value;
    
    if (chipElement.classList.contains('active')) {
        // Remove tag
        // Regex to match tag and any trailing or leading space
        const regex = new RegExp(`\\s*${tag}\\s*`, 'g');
        text = text.replace(regex, ' ').trim();
        chipElement.classList.remove('active');
    } else {
        // Add tag
        // Append before URL or at the end
        if (state.selectedRelease && text.includes(state.selectedRelease.link)) {
            // Insert before the link
            const urlIndex = text.indexOf(state.selectedRelease.link);
            text = text.slice(0, urlIndex).trim() + ` ${tag} ` + text.slice(urlIndex);
        } else {
            text = text + ` ${tag}`;
        }
        chipElement.classList.add('active');
    }
    
    // Clean spaces
    text = text.replace(/\s+/g, ' ').trim();
    DOM.tweetTextarea.value = text;
    updateCharCounter();
}

// Calculate Twitter text length (accounting for URL length weighting)
function calculateXLength(text) {
    if (!state.selectedRelease) return text.length;
    
    const link = state.selectedRelease.link;
    if (text.includes(link)) {
        // Remove link to get text length, and add fixed URL char weight
        const textWithoutLink = text.replace(link, '');
        return textWithoutLink.length + X_URL_CHAR_WEIGHT;
    }
    
    return text.length;
}

// Open Tweet Window
function executeTweetIntent() {
    const text = DOM.tweetTextarea.value;
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'width=550,height=420,toolbar=0,status=0');
}

// Loading state controller
function showLoading(isLoading) {
    DOM.loadingState.style.display = isLoading ? 'block' : 'none';
    if (isLoading) {
        DOM.releaseNotesGrid.style.display = 'none';
        DOM.emptyState.style.display = 'none';
        DOM.errorState.style.display = 'none';
    }
}

// Error state controller
function showError(msg) {
    if (msg) {
        DOM.errorMessage.textContent = msg;
        DOM.errorState.style.display = 'flex';
        DOM.releaseNotesGrid.style.display = 'none';
        DOM.emptyState.style.display = 'none';
    } else {
        DOM.errorState.style.display = 'none';
    }
}
