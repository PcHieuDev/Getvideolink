// DOM Elements
const apiKeyInput = document.getElementById('apiKey');
const channelUrlInput = document.getElementById('channelUrl');
const fetchBtn = document.getElementById('fetchBtn');
const statusDiv = document.getElementById('status');
const progressWrapper = document.getElementById('progressWrapper');
const progressFill = document.getElementById('progressFill');
const progressText = document.getElementById('progressText');
const channelInfo = document.getElementById('channelInfo');

const filterSection = document.getElementById('filterSection');
const searchKeywordInput = document.getElementById('searchKeyword');
const durationFilter = document.getElementById('durationFilter');
const sortFilter = document.getElementById('sortFilter');
const spanishFilter = document.getElementById('spanishFilter');

const videoGrid = document.getElementById('videoGrid');
const resultsCount = document.getElementById('resultsCount');

const videoListTextarea = document.getElementById('videoListTextarea');
const addToListBtn = document.getElementById('addToListBtn');
const copyListBtn = document.getElementById('copyListBtn');



// State
let allVideos = [];
let currentFilteredVideos = [];
let currentAPIKey = localStorage.getItem('ytFilterAPIKey') || '';
let savedVideoList = localStorage.getItem('ytFilterVideoList') || '';
let lastNewLinks = []; // Lưu link mới nhất để copy

// Initialize UI with saved key if exists
if (currentAPIKey) apiKeyInput.value = currentAPIKey;
if (savedVideoList) videoListTextarea.value = savedVideoList;

// Restore trạng thái Videos (Phòng khi back lại trang hoặc F5)
const cachedVideos = sessionStorage.getItem('ytFilterAllVideos');
if (cachedVideos) {
    try {
        allVideos = JSON.parse(cachedVideos);
        const cachedChannelHTML = sessionStorage.getItem('ytFilterChannelHTML');
        if (cachedChannelHTML) {
            channelInfo.innerHTML = cachedChannelHTML;
            channelInfo.style.display = 'flex';
        }
        applyFilters();
    } catch(e) {}
}

// Lưu cuộn tự động
window.addEventListener('scroll', () => {
    sessionStorage.setItem('ytFilterScrollPos', window.scrollY);
});

// Khôi phục cuộn khi tải lại trang (chờ render xong)
window.addEventListener('load', () => {
    const scrollPos = sessionStorage.getItem('ytFilterScrollPos');
    if (scrollPos) {
        setTimeout(() => {
            window.scrollTo({ top: parseInt(scrollPos), behavior: 'instant' });
        }, 100);
    }
});

// Event Listeners
fetchBtn.addEventListener('click', startFetching);

videoListTextarea.addEventListener('input', () => {
    localStorage.setItem('ytFilterVideoList', videoListTextarea.value);
});

addToListBtn.addEventListener('click', appendToCollectionList);
copyListBtn.addEventListener('click', copyCollectionList);

// Youtube specific duration parsing (ISO 8601) e.g., PT1H2M10S
function parseDuration(pt) {
    const match = pt.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!match) return 0;
    const h = parseInt(match[1] || 0);
    const m = parseInt(match[2] || 0);
    const s = parseInt(match[3] || 0);
    return h * 3600 + m * 60 + s;
}

function formatDuration(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatViews(views) {
    if (!views) return '0';
    const num = parseInt(views);
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toLocaleString();
}

function setStatus(message, isError = false) {
    statusDiv.textContent = message;
    statusDiv.className = 'status-message ' + (isError ? 'error' : 'success');
}

// Simple heuristic to detect if title is likely Spanish
// Since YouTube's API only occasionally relies on 'defaultAudioLanguage', 
// we will combine both the API tag and text analysis.
function isSpanishTitle(title, defaultLang) {
    // Nếu API định dạng sẵn ngôn ngữ
    if (defaultLang && defaultLang.toLowerCase().startsWith('es')) return true;
    
    // Làm sạch tiêu đề để check từ vựng độc lập (bỏ dấu câu)
    const lowerTitle = " " + title.toLowerCase().replace(/[.,!?:;()\[\]"']/g, ' ') + " ";
    
    // 1. Loại trừ nếu xuất hiện quá nhiều từ vựng đặc trưng tiếng Anh
    const englishWords = [" the ", " in ", " of ", " and ", " to ", " is ", " it ", " you ", " that ", " for ", " on ", " are ", " with ", " how ", " what ", " why ", " my ", " your ", " this "];
    let engCount = 0;
    for (let w of englishWords) {
        if (lowerTitle.includes(w)) engCount++;
    }
    // Nếu là câu tiếng Anh chuẩn thì khả năng cao rất nhiều từ nối tiếng Anh
    if (engCount >= 2) return false;

    // 2. Dấu hiệu nhận biết cực kỳ mạnh qua ký tự đặc biệt của tiếng Tây Ban Nha
    if (/[ñ¿¡]/.test(title.toLowerCase())) return true;
    if (/[áéíóú]/.test(title.toLowerCase()) && !lowerTitle.includes(" pokemon ")) return true; // (pokemon hay bị có dấu é)

    // 3. Các từ vựng Tây Ban Nha có độ tin cậy cao
    const spanishStrongWords = [" los ", " las ", " una ", " que ", " por ", " para ", " como ", " pero ", " más ", " sus ", " del ", " al ", " lo ", " este ", " esta ", " todo ", " hacer ", " vida ", " mejor ", " khi nào "];
    let matches = 0;
    for (let word of spanishStrongWords) {
        if (lowerTitle.includes(word)) matches += 1;
    }

    // 4. Các từ Tây Ban Nha dễ bị trùng lặp với từ loại tiếng Anh/Việt (vd: la => LA, en -> end...)
    const spanishWeakWords = [" el ", " la ", " un ", " de ", " en ", " y ", " a ", " con ", " su ", " mi ", " te "];
    for (let word of spanishWeakWords) {
         if (lowerTitle.includes(word)) matches += 0.5;
    }

    // Yêu cầu ít nhất độ uy tín phải từ 1.5 trở lên
    return matches >= 1.5;
}

async function fetchJSON(url) {
    const response = await fetch(url);
    if (!response.ok) {
        let errorMsg = `HTTP Error: ${response.status}`;
        try {
            const errJson = await response.json();
            if(errJson.error && errJson.error.message) errorMsg = errJson.error.message;
        } catch(e) {}
        throw new Error(errorMsg);
    }
    return await response.json();
}

async function startFetching() {
    currentAPIKey = apiKeyInput.value.trim();
    let urlInput = channelUrlInput.value.trim();

    if (!currentAPIKey) {
        return setStatus('Vui lòng nhập API Key!', true);
    }
    if (!urlInput) {
        return setStatus('Vui lòng nhập đường dẫn kênh YouTube!', true);
    }

    // Save the API key to localStorage for future use
    localStorage.setItem('ytFilterAPIKey', currentAPIKey);

    fetchBtn.disabled = true;
    fetchBtn.textContent = 'Đang xử lý...';
    setStatus('');
    allVideos = [];
    videoGrid.innerHTML = '';

    try {
        let isPlaylist = false;
        let explicitPlaylistId = '';
        
        try {
            const url = new URL(urlInput);
            if (url.searchParams.has('list')) {
                isPlaylist = true;
                explicitPlaylistId = url.searchParams.get('list');
            }
        } catch(e) {}
        
        if (!isPlaylist && urlInput.match(/^(PL|UU|FL|RD)[a-zA-Z0-9_-]+$/)) {
             isPlaylist = true;
             explicitPlaylistId = urlInput;
        }

        let targetPlaylistId = '';
        let channelId = '';
        let videoSource = document.getElementById('videoSource').value;

        if (isPlaylist) {
            setStatus('Đang lấy thông tin Playlist...');
            const playlistData = await fetchJSON(`https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id=${explicitPlaylistId}&key=${currentAPIKey}`);
            
            if (!playlistData.items || playlistData.items.length === 0) {
                throw new Error('Không tìm thấy Playlist! Có thể link sai hoặc Playlist đang ở chế độ Riêng tư.');
            }
            
            const playlist = playlistData.items[0];
            targetPlaylistId = explicitPlaylistId;
            videoSource = 'uploads'; // Ép kiểu dùng API playlistItems cho Playlist
            
            // Cập nhật UI
            const thumbUrl = playlist.snippet.thumbnails?.default?.url || playlist.snippet.thumbnails?.medium?.url || '';
            document.getElementById('channelAvatar').src = thumbUrl;
            document.getElementById('channelTitle').textContent = 'Playlist: ' + playlist.snippet.title;
            document.getElementById('channelStats').textContent = `${playlist.contentDetails.itemCount} Video`;
            channelInfo.style.display = 'flex';
        } else {
            // 1. Extract Handle or ID
            channelId = await getChannelIdFromInput(urlInput);
            
            // 2. Lấy thông tin kênh (Tên, avatar, uploads playlist)
            setStatus('Đang lấy thông tin kênh...');
            const channelData = await fetchJSON(`https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&id=${channelId}&key=${currentAPIKey}`);
            
            if (!channelData.items || channelData.items.length === 0) {
                throw new Error('Không tìm thấy kênh!');
            }

            const channel = channelData.items[0];
            targetPlaylistId = channel.contentDetails.relatedPlaylists.uploads;
            
            // Cập nhật UI kênh
            document.getElementById('channelAvatar').src = channel.snippet.thumbnails.default.url;
            document.getElementById('channelTitle').textContent = channel.snippet.title;
            document.getElementById('channelStats').textContent = `${formatViews(channel.statistics.subscriberCount)} đăng ký • ${formatViews(channel.statistics.videoCount)} Video`;
            channelInfo.style.display = 'flex';
        }

        progressWrapper.style.display = 'block';
        
        let nextPageToken = '';
        let videoIds = [];
        let totalFetched = 0;

        if (videoSource === 'uploads') {
            setStatus('Đang tải danh sách video... Có thể mất vài phút với kênh lớn hoặc Playlist dài.');
            do {
                const playlistUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${targetPlaylistId}&maxResults=50&key=${currentAPIKey}${nextPageToken ? '&pageToken=' + nextPageToken : ''}`;
                const playlistData = await fetchJSON(playlistUrl);
                
                const idsObj = playlistData.items.map(item => item.contentDetails.videoId);
                videoIds.push(...idsObj);
                
                totalFetched += idsObj.length;
                progressText.textContent = `Đang lấy danh sách ID: ${totalFetched} videos...`;
                
                nextPageToken = playlistData.nextPageToken;
                
                // Giới hạn max 2000 video để tránh hết quota API
                if(videoIds.length >= 2000) break;
                
            } while (nextPageToken);
        } else if (videoSource === 'streams') {
            setStatus('Đang tìm kiếm luồng trực tiếp (Streams)... Quá trình này sẽ tốn nhiều Quota API.');
            do {
                const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=id&channelId=${channelId}&type=video&eventType=completed&maxResults=50&key=${currentAPIKey}${nextPageToken ? '&pageToken=' + nextPageToken : ''}`;
                const searchData = await fetchJSON(searchUrl);
                
                const idsObj = searchData.items.map(item => item.id.videoId).filter(Boolean);
                videoIds.push(...idsObj);
                
                totalFetched += idsObj.length;
                progressText.textContent = `Đang tìm ID Livestream: ${totalFetched} streams...`;
                
                nextPageToken = searchData.nextPageToken;
                
                // Giới hạn max 2000 video để tránh hết quota API
                if(videoIds.length >= 2000) break;
                
            } while (nextPageToken);
        }

        // 4. Lấy chi tiết thống kê của các video (Views, Duration, Title)
        setStatus('Đang phân tích dữ liệu chi tiết của video...');
        
        // Chia videoIds thành các chunks 50 (giới hạn của API)
        for (let i = 0; i < videoIds.length; i += 50) {
            const chunk = videoIds.slice(i, i + 50);
            const videosUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${chunk.join(',')}&key=${currentAPIKey}`;
            const videosData = await fetchJSON(videosUrl);
            
            videosData.items.forEach(v => {
                allVideos.push({
                    id: v.id,
                    title: v.snippet.title,
                    publishedAt: new Date(v.snippet.publishedAt),
                    thumbnail: v.snippet.thumbnails.medium ? v.snippet.thumbnails.medium.url : (v.snippet.thumbnails.default ? v.snippet.thumbnails.default.url : ''),
                    durationParsed: parseDuration(v.contentDetails.duration),
                    viewCount: parseInt(v.statistics.viewCount || 0),
                    lang: v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage || '',
                    isSpanish: isSpanishTitle(v.snippet.title, v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage)
                });
            });

            // Update progress bar
            const percent = Math.round((allVideos.length / videoIds.length) * 100);
            progressFill.style.width = `${percent}%`;
            progressText.textContent = `Đã phân tích: ${allVideos.length} / ${videoIds.length} video`;
        }

        setStatus('Tải dữ liệu hoàn tất!', false);
        
        // Lưu cache để khi thoát ra vào lại không bị mất
        sessionStorage.setItem('ytFilterAllVideos', JSON.stringify(allVideos));
        sessionStorage.setItem('ytFilterChannelHTML', channelInfo.innerHTML);
        
        setTimeout(() => { progressWrapper.style.display = 'none'; }, 2000);
        
        // Áp dụng bộ lọc đã chọn sẵn
        applyFilters();

    } catch (error) {
        setStatus(`Lỗi: ${error.message}`, true);
        progressWrapper.style.display = 'none';
    } finally {
        fetchBtn.disabled = false;
        fetchBtn.textContent = 'Lấy Dữ Liệu Kênh';
    }
}

async function getChannelIdFromInput(input) {
    input = input.trim();
    // Trích xuất ID trực tiếp (bắt đầu bằng UC và có 24 ký tự)
    if (input.startsWith('UC') && input.length === 24) return input;
    
    let handleOrQuery = input;

    // Phân tích URL
    if (input.includes('youtube.com/') || input.includes('youtu.be/')) {
        try {
            const url = new URL(input);
            const pathSegments = url.pathname.split('/').filter(Boolean);
            
            if (pathSegments.length > 0) {
                if (pathSegments[0] === 'channel' && pathSegments[1]) {
                    return pathSegments[1];
                } else if (pathSegments[0] === 'user' && pathSegments[1]) {
                    // Try forUsername
                    const usernameUrl = `https://www.googleapis.com/youtube/v3/channels?part=id&forUsername=${encodeURIComponent(pathSegments[1])}&key=${currentAPIKey}`;
                    const data = await fetchJSON(usernameUrl);
                    if (data.items && data.items.length > 0) return data.items[0].id;
                    handleOrQuery = pathSegments[1];
                } else if (pathSegments[0] === 'c' && pathSegments[1]) {
                    handleOrQuery = pathSegments[1];
                } else {
                    // Xử lý các trường hợp handle trực tiếp trên đường dẫn như /@MrBeast
                    handleOrQuery = pathSegments[0];
                }
            }
        } catch(e) {
            handleOrQuery = input;
        }
    }

    // Nếu biến handleOrQuery có dạng @Username (Theo tiêu chuẩn mới của YouTube)
    if (handleOrQuery.startsWith('@')) {
        const handleUrl = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(handleOrQuery)}&key=${currentAPIKey}`;
        try {
            const data = await fetchJSON(handleUrl);
            if (data.items && data.items.length > 0) return data.items[0].id;
        } catch(e) { } // Xảy ra lỗi quota hoặc gì đó thì bỏ qua để xuống Search fallback
    }

    // Fallback: Tìm kiếm qua Search API (Tuy nhiên có thể trả về sai kênh nếu tên quá phổ biến)
    const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(handleOrQuery)}&maxResults=1&key=${currentAPIKey}`;
    const searchData = await fetchJSON(searchUrl);
    if (searchData.items && searchData.items.length > 0) {
        return searchData.items[0].snippet.channelId;
    }
    
    throw new Error("Không thể trích xuất ID kênh. Hãy thử nhập trực tiếp Channel ID (Bắt đầu bằng UC...).");
}

// Lọc và Render
function applyFilters() {
    const keyword = searchKeywordInput.value.toLowerCase();
    const duration = durationFilter.value;
    const sortMode = sortFilter.value;
    const requireSpanish = spanishFilter.checked;

    let result = allVideos.filter(v => {
        // Keyword
        if (keyword && !v.title.toLowerCase().includes(keyword)) return false;
        // Spanish
        if (requireSpanish && !v.isSpanish) return false;
        // Duration
        if (duration === 'under_5' && v.durationParsed >= 300) return false;
        if (duration === '5_10' && (v.durationParsed < 300 || v.durationParsed >= 600)) return false;
        if (duration === '10_15' && (v.durationParsed < 600 || v.durationParsed >= 900)) return false;
        if (duration === '15_20' && (v.durationParsed < 900 || v.durationParsed >= 1200)) return false;
        if (duration === '20_30' && (v.durationParsed < 1200 || v.durationParsed >= 1800)) return false;
        if (duration === 'over_30' && v.durationParsed < 1800) return false;
        return true;
    });

    // Sắp xếp
    result.sort((a, b) => {
        if (sortMode === 'view_desc') return b.viewCount - a.viewCount;
        if (sortMode === 'view_asc') return a.viewCount - b.viewCount;
        if (sortMode === 'date_desc') return b.publishedAt - a.publishedAt;
        if (sortMode === 'date_asc') return a.publishedAt - b.publishedAt;
        return 0;
    });

    currentFilteredVideos = result;
    renderVideos(result);
}

function renderVideos(videos) {
    resultsCount.textContent = videos.length;
    videoGrid.innerHTML = '';

    if (videos.length === 0) {
        videoGrid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-secondary); padding: 3rem;">Không tìm thấy video nào phù hợp với bộ lọc.</div>`;
        return;
    }

    const fragment = document.createDocumentFragment();
    
    videos.forEach(v => {
        const div = document.createElement('div');
        div.className = 'video-card';
        div.innerHTML = `
            <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" class="video-thumb">
                <img src="${v.thumbnail}" loading="lazy" alt="Thumbnail">
                <span class="video-duration">${formatDuration(v.durationParsed)}</span>
            </a>
            <div class="video-info">
                <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" class="video-title" title="${v.title}">${v.title}</a>
                <div class="video-stats">
                    <span class="views-count">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                        ${(v.viewCount).toLocaleString()}
                    </span>
                    ${v.isSpanish ? '<span class="lang-badge">ES</span>' : ''}
                </div>
            </div>
        `;
        fragment.appendChild(div);
    });

    videoGrid.appendChild(fragment);
}

function appendToCollectionList() {
    if (!currentFilteredVideos || currentFilteredVideos.length === 0) {
        alert("Không có video nào trong kết quả lọc để thêm!");
        return;
    }

    let currentText = videoListTextarea.value.trim();
    let currentLinks = currentText ? currentText.split('\n').map(l => l.trim()).filter(Boolean) : [];
    
    // Thu thập ID đã có
    let existingIds = new Set();
    const ytRegex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
    
    currentLinks.forEach(link => {
        const match = link.match(ytRegex);
        if (match && match[1]) {
            existingIds.add(match[1]);
        }
    });

    let addedCount = 0;
    let newLinks = [];
    currentFilteredVideos.forEach(v => {
        if (!existingIds.has(v.id)) {
            newLinks.push(`https://www.youtube.com/watch?v=${v.id}`);
            existingIds.add(v.id); // Add to set to also avoid duplicates within currentFilteredVideos if any
            addedCount++;
        }
    });

    if (addedCount > 0) {
        // Ghép link cũ + link mới lại (giữ nguyên link đã có, thêm link mới vào cuối)
        const combined = [...currentLinks, ...newLinks];
        videoListTextarea.value = combined.join('\n');
        localStorage.setItem('ytFilterVideoList', videoListTextarea.value); // Lưu vào local
        lastNewLinks = newLinks; // Lưu link mới để nút copy dùng
        videoListTextarea.classList.remove('glow');
        void videoListTextarea.offsetWidth; // trigger reflow
        videoListTextarea.classList.add('glow');
        // Cập nhật label nút copy
        copyListBtn.textContent = `Sao chép ${addedCount} link mới`;
        alert(`Thành công! Đã thêm ${addedCount} video mới vào danh sách (đã lọc trùng).`);
    } else {
        alert("Thêm thất bại do toàn bộ video kết quả đã có sẵn trong danh sách của bạn rồi!");
    }
}

function copyCollectionList() {
    // Nếu có link mới thì copy link mới, không thì copy toàn bộ
    const textToCopy = lastNewLinks.length > 0
        ? lastNewLinks.join('\n')
        : videoListTextarea.value;

    if (!textToCopy) return;
    navigator.clipboard.writeText(textToCopy);
    const originalText = copyListBtn.textContent;
    copyListBtn.textContent = '✓ Đã sao chép!';
    setTimeout(() => {
        copyListBtn.textContent = lastNewLinks.length > 0
            ? `Sao chép ${lastNewLinks.length} link mới`
            : originalText;
    }, 2000);
}
