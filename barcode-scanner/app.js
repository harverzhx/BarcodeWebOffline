/* =============================================
   Barcode Scanner System - Application Logic
   ============================================= */
(function () {
    'use strict';

    // --- Format map: Quagga internal names -> human-readable labels ---
    var FORMAT_MAP = {
        code_128: 'Code 128',
        code_39: 'Code 39',
        ean_13: 'EAN-13',
        ean_8: 'EAN-8',
        upc_a: 'UPC-A',
        upc_e: 'UPC-E',
        qr_code: 'QR Code'
    };

    // --- BarcodeScanner: main application controller ---
    function BarcodeScanner() {
        // DOM element cache
        this.el = {};

        // Application state
        this.state = {
            isScanning: false,
            isFrontCamera: false,
            torchOn: false,
            lastCode: null,
            lastTime: 0,
            duplicateDelay: 3000,
            history: [],
            qrTimer: null,
            flashTimer: null
        };

        this._cacheDOM();
        this._bindEvents();
    }

    // ---- Cache DOM element references ---------------------------------------
    BarcodeScanner.prototype._cacheDOM = function () {
        var el = this.el;
        el.start = document.getElementById('btnStart');
        el.stop = document.getElementById('btnStop');
        el.switchBtn = document.getElementById('btnSwitch');
        el.flashBtn = document.getElementById('btnFlash');
        el.headerStatus = document.getElementById('headerStatus');
        el.scannerContainer = document.getElementById('scannerContainer');
        el.scannerPlaceholder = document.getElementById('scannerPlaceholder');
        el.scanOverlay = document.getElementById('scanOverlay');
        el.scanLine = document.getElementById('scanLine');
        el.scanFlash = document.getElementById('scanFlash');
        el.interactive = document.getElementById('interactive');
        el.resultPanel = document.getElementById('resultPanel');
        el.resultValue = document.getElementById('resultValue');
        el.resultType = document.getElementById('resultType');
        el.resultTime = document.getElementById('resultTime');
        el.duplicateDelay = document.getElementById('duplicateDelay');
        el.historyBody = document.getElementById('historyBody');
        el.searchInput = document.getElementById('searchInput');
        el.exportBtn = document.getElementById('btnExport');
        el.clearBtn = document.getElementById('btnClear');
        el.scanCount = document.getElementById('scanCount');
        el.toast = document.getElementById('toast');
    };

    // ---- Bind event listeners ------------------------------------------------
    BarcodeScanner.prototype._bindEvents = function () {
        var self = this;
        this.el.start.addEventListener('click', function () { self._startCamera(); });
        this.el.stop.addEventListener('click', function () { self._stopCamera(); });
        this.el.switchBtn.addEventListener('click', function () { self._switchCamera(); });
        this.el.flashBtn.addEventListener('click', function () { self._toggleTorch(); });
        this.el.duplicateDelay.addEventListener('change', function () {
            self.state.duplicateDelay = parseInt(this.value, 10) * 1000;
        });
        this.el.searchInput.addEventListener('input', function () {
            self._renderHistory(this.value.trim());
        });
        this.el.exportBtn.addEventListener('click', function () { self._exportCSV(); });
        this.el.clearBtn.addEventListener('click', function () { self._clearHistory(); });
    };

    // ---- Camera: start scanning ---------------------------------------------
    BarcodeScanner.prototype._startCamera = function () {
        var self = this;
        if (this.state.isScanning) return;

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this._showToast('Camera access not supported in this browser', 'error');
            this._setControlsIdle();
            return;
        }

        if (typeof Quagga === 'undefined') {
            this._showToast('Scanner library failed to load. Check internet connection.', 'error');
            this._setControlsIdle();
            return;
        }

        this._unlockAudio();
        this._setControlsLoading(true);
        this._showToast('Requesting camera access...', 'info');

        var facingMode = this.state.isFrontCamera ? 'user' : 'environment';
        var initTimedOut = false;

        // Safety timeout if Quagga.init never calls back (e.g., browser hang)
        var initTimeout = setTimeout(function () {
            initTimedOut = true;
            console.error('Quagga init timed out');
            self._showToast('Camera initialization timed out', 'error');
            self._setControlsIdle();
        }, 15000);

        var config = {
            inputStream: {
                name: 'Live',
                type: 'LiveStream',
                target: self.el.interactive,
                constraints: {
                    width: 640,
                    height: 480,
                    facingMode: facingMode
                }
            },
            locate: true,
            numOfWorkers: 0,
            decoder: {
                readers: [
                    'code_128_reader',
                    'ean_reader',
                    'ean_8_reader',
                    'code_39_reader',
                    'upc_reader',
                    'upc_e_reader'
                ]
            },
            locator: {
                halfSample: true,
                patchSize: 'small'
            }
        };

        console.log('Quagga init starting with facingMode:', facingMode);
        Quagga.init(config, function (err) {
            clearTimeout(initTimeout);
            if (initTimedOut) return;

            if (err) {
                console.error('Quagga init error:', err);
                // If environment camera fails, try user facing
                if (!self.state.isFrontCamera && (err.name === 'OverconstrainedError' || (err.message && err.message.indexOf('facingMode') !== -1))) {
                    console.log('Retrying with facingMode: user');
                    self.state.isFrontCamera = true;
                    self._startCamera();
                    return;
                }
                // Try direct camera fallback (QR-only)
                self._startDirectCamera();
                return;
            }

            console.log('Quagga init success, starting');
            try {
                Quagga.start();
            } catch (e) {
                console.error('Quagga start error:', e);
                self._startDirectCamera();
                return;
            }

            self.state.isScanning = true;
            self._onCameraStarted();
            self._startQRScanning();

            Quagga.onDetected(function (result) {
                if (result && result.codeResult && result.codeResult.code) {
                    var format = result.codeResult.format || 'unknown';
                    var code = result.codeResult.code;
                    self._handleDetection(code, format);
                }
            });
        });
    };

    // ---- Fallback: start camera directly without Quagga (QR-only) -----------
    BarcodeScanner.prototype._startDirectCamera = function () {
        var self = this;

        this._showToast('Starting direct camera (QR-only mode)...', 'info');

        var facingMode = this.state.isFrontCamera ? 'user' : 'environment';

        navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480, facingMode: facingMode },
            audio: false
        }).then(function (stream) {
            // Remove any existing video in interactive
            var existingVideo = self.el.interactive.querySelector('video');
            if (existingVideo) existingVideo.remove();

            var video = document.createElement('video');
            video.setAttribute('autoplay', 'true');
            video.setAttribute('muted', 'true');
            video.setAttribute('playsinline', 'true');
            video.style.width = '100%';
            video.style.height = 'auto';
            video.style.maxHeight = '100%';
            video.srcObject = stream;
            self.el.interactive.appendChild(video);

            self._fallbackStream = stream;
            self.state.isScanning = true;
            self._onCameraStarted();
            self._showToast('QR-only mode active (1D scanning unavailable)', 'info');
            self._startQRScanning();
        }).catch(function (err) {
            console.error('Direct camera error:', err);
            self._handleCameraError(err);
            self._setControlsIdle();
        });
    };

    // ---- Camera: stop scanning ----------------------------------------------
    BarcodeScanner.prototype._stopCamera = function () {
        if (!this.state.isScanning) return;

        this._stopQRScanning();

        // Stop Quagga if active
        try {
            Quagga.offDetected();
            Quagga.stop();
        } catch (e) {
            // Quagga not running — that's fine
        }

        // Stop fallback stream if active
        if (this._fallbackStream) {
            this._fallbackStream.getTracks().forEach(function (t) { t.stop(); });
            this._fallbackStream = null;
            var v = this.el.interactive.querySelector('video');
            if (v) v.remove();
        }

        this.state.isScanning = false;
        this.state.torchOn = false;
        this._onCameraStopped();
        this._setControlsIdle();
        this._showToast('Camera stopped', 'info');
    };

    // ---- Camera: switch between front and back ------------------------------
    BarcodeScanner.prototype._switchCamera = function () {
        if (!this.state.isScanning) {
            this.state.isFrontCamera = !this.state.isFrontCamera;
            return;
        }

        var self = this;
        this.state.isFrontCamera = !this.state.isFrontCamera;
        this.state.isScanning = false;
        this.state.torchOn = false;

        this._stopQRScanning();

        try {
            Quagga.offDetected();
            Quagga.stop();
        } catch (e) { /* ignore */ }

        if (this._fallbackStream) {
            this._fallbackStream.getTracks().forEach(function (t) { t.stop(); });
            this._fallbackStream = null;
        }
        var v = this.el.interactive.querySelector('video');
        if (v) v.remove();

        this.el.scannerPlaceholder.classList.remove('hidden');
        this.el.scanOverlay.classList.remove('visible');
        this.el.scannerContainer.classList.remove('active');
        this.el.headerStatus.textContent = 'Offline';
        this.el.headerStatus.classList.remove('active');
        this._setControlsIdle();

        setTimeout(function () {
            self._startCamera();
        }, 300);
    };

    // ---- Torch / Flashlight toggle ------------------------------------------
    BarcodeScanner.prototype._toggleTorch = function () {
        if (!this.state.isScanning) return;

        var self = this;
        var video = this.el.interactive.querySelector('video');
        if (!video || !video.srcObject) {
            this._showToast('Camera not available', 'error');
            return;
        }

        var track = video.srcObject.getVideoTracks()[0];
        if (!track) return;

        var capabilities = track.getCapabilities && track.getCapabilities();
        if (!capabilities || !capabilities.torch) {
            this._showToast('Flashlight not supported on this device', 'error');
            return;
        }

        self.state.torchOn = !self.state.torchOn;
        track.applyConstraints({
            advanced: [{ torch: self.state.torchOn }]
        }).catch(function () {
            self.state.torchOn = !self.state.torchOn;
            self._showToast('Failed to toggle flashlight', 'error');
        });
    };

    // ---- Called after camera successfully starts ----------------------------
    BarcodeScanner.prototype._onCameraStarted = function () {
        this.el.scannerPlaceholder.classList.add('hidden');
        this.el.scanOverlay.classList.add('visible');
        this.el.scannerContainer.classList.add('active');
        this.el.headerStatus.textContent = 'Live';
        this.el.headerStatus.classList.add('active');
        this.el.resultPanel.className = 'result-panel idle';

        this._setControlsScanning();
        this._showToast('Scanner ready', 'success');
    };

    // ---- Called when camera stops -------------------------------------------
    BarcodeScanner.prototype._onCameraStopped = function () {
        this.el.scannerPlaceholder.classList.remove('hidden');
        this.el.scanOverlay.classList.remove('visible');
        this.el.scannerContainer.classList.remove('active');
        this.el.headerStatus.textContent = 'Offline';
        this.el.headerStatus.classList.remove('active');

        // Reset result panel
        this.el.resultPanel.className = 'result-panel idle';
        this.el.resultValue.textContent = '---';
        this.el.resultType.textContent = '---';
        this.el.resultTime.textContent = '---';
    };

    // ---- Handle camera permission / init errors -----------------------------
    BarcodeScanner.prototype._handleCameraError = function (err) {
        var msg = 'Failed to access camera. ';
        if (err.type === 'PermissionDeniedError' || err.name === 'NotAllowedError') {
            msg += 'Camera permission denied. Please allow camera access in your browser settings.';
        } else if (err.type === 'NotFoundError' || err.name === 'NotFoundError') {
            msg += 'No camera found on this device.';
        } else if (err.type === 'NotReadableError' || err.name === 'NotReadableError') {
            msg += 'Camera is being used by another application.';
        } else if (err.type === 'OverconstrainedError' || err.name === 'OverconstrainedError') {
            msg += 'Camera does not support the required resolution.';
        } else {
            msg += err.message || 'Unknown error.';
        }

        this._showToast(msg, 'error');
        this.el.scannerContainer.classList.add('has-error');
        setTimeout(this._clearErrorState.bind(this), 4000);
    };

    BarcodeScanner.prototype._clearErrorState = function () {
        this.el.scannerContainer.classList.remove('has-error');
    };

    // ---- Handle successful barcode detection --------------------------------
    BarcodeScanner.prototype._handleDetection = function (code, format) {
        if (!this.state.isScanning) return;

        // Sanitize barcode value (remove null bytes and control chars)
        code = this._sanitize(code);
        if (!code) return;

        // Duplicate prevention
        var now = Date.now();
        if (code === this.state.lastCode &&
            (now - this.state.lastTime) < this.state.duplicateDelay) {
            return;
        }

        this.state.lastCode = code;
        this.state.lastTime = now;

        // Map format name
        var displayFormat = FORMAT_MAP[format] || format.toUpperCase().replace('_', ' ');

        // Get human-readable timestamp
        var timestamp = this._getTimestamp();

        // Update UI
        this._updateResultUI(code, displayFormat, timestamp);

        // Play beep
        this._playBeep();

        // Flash green
        this._flashGreen();

        // Add to history
        this._addToHistory({
            code: code,
            type: displayFormat,
            time: timestamp,
            timestamp: now
        });
    };

    // ---- Update result panel with scan data ---------------------------------
    BarcodeScanner.prototype._updateResultUI = function (code, type, time) {
        this.el.resultValue.textContent = code;
        this.el.resultType.textContent = type;
        this.el.resultTime.textContent = time;
        this.el.resultPanel.className = 'result-panel success';
    };

    // ---- Flash green overlay on successful scan -----------------------------
    BarcodeScanner.prototype._flashGreen = function () {
        var flash = this.el.scanFlash;
        flash.className = 'scan-flash';
        // Force reflow
        void flash.offsetWidth;
        flash.classList.add('flash');
    };

    // ---- QR Code scanning via jsQR on interval ------------------------------
    BarcodeScanner.prototype._startQRScanning = function () {
        var self = this;

        // Create offscreen canvas for QR frame capture
        var canvas = document.createElement('canvas');
        var ctx = canvas.getContext('2d', { willReadFrequently: true });

        // Process every 800ms
        this.state.qrTimer = setInterval(function () {
            if (!self.state.isScanning) return;

            var video = self.el.interactive.querySelector('video');
            if (!video || video.readyState < 2 || !video.videoWidth) return;

            var w = video.videoWidth;
            var h = video.videoHeight;

            // Limit resolution for performance
            var MAX = 640;
            if (w > MAX) {
                h = Math.round(h * MAX / w);
                w = MAX;
            }
            if (h > MAX) {
                w = Math.round(w * MAX / h);
                h = MAX;
            }

            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(video, 0, 0, w, h);

            try {
                var imageData = ctx.getImageData(0, 0, w, h);
                var result = jsQR(imageData.data, imageData.width, imageData.height);

                if (result && result.data) {
                    self._handleDetection(result.data, 'qr_code');
                }
            } catch (e) {
                // Silently skip frame on error
            }
        }, 800);
    };

    BarcodeScanner.prototype._stopQRScanning = function () {
        if (this.state.qrTimer) {
            clearInterval(this.state.qrTimer);
            this.state.qrTimer = null;
        }
    };

    // ---- Get formatted timestamp --------------------------------------------
    BarcodeScanner.prototype._getTimestamp = function () {
        var d = new Date();
        var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
            ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    };

    // ---- Pre-unlock AudioContext for iOS Safari -----------------------------
    BarcodeScanner.prototype._unlockAudio = function () {
        try {
            var ctx = new (window.AudioContext || window.webkitAudioContext)();
            if (ctx.state === 'suspended') {
                ctx.resume();
            }
            ctx.close();
        } catch (e) { /* ignore */ }
    };

    // ---- Play beep sound using Web Audio API --------------------------------
    BarcodeScanner.prototype._playBeep = function () {
        try {
            var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            var osc = audioCtx.createOscillator();
            var gain = audioCtx.createGain();

            osc.connect(gain);
            gain.connect(audioCtx.destination);

            osc.frequency.setValueAtTime(1200, audioCtx.currentTime);
            osc.type = 'sine';

            gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.18);

            osc.start(audioCtx.currentTime);
            osc.stop(audioCtx.currentTime + 0.18);

            // Auto-close after sound completes
            setTimeout(function () {
                audioCtx.close();
            }, 500);
        } catch (e) {
            // Audio not available or blocked - scan still works
        }
    };

    // ---- History management --------------------------------------------------
    BarcodeScanner.prototype._addToHistory = function (record) {
        this.state.history.unshift(record);

        // Keep max 500 records
        if (this.state.history.length > 500) {
            this.state.history.length = 500;
        }

        this._renderHistory(this.el.searchInput.value.trim());

        // Update scan count badge
        var count = this.state.history.length;
        this.el.scanCount.textContent = 'Scans: ' + count;
    };

    BarcodeScanner.prototype._renderHistory = function (query) {
        var data = this.state.history;

        // Filter by search query if provided
        if (query) {
            var q = query.toLowerCase();
            data = data.filter(function (r) {
                return r.code.toLowerCase().indexOf(q) !== -1 ||
                    r.type.toLowerCase().indexOf(q) !== -1;
            });
        }

        var tbody = this.el.historyBody;

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="empty-state">' +
                (query ? 'No records match your search' : 'No scans recorded yet') +
                '</td></tr>';
            return;
        }

        var html = [];
        for (var i = 0; i < data.length; i++) {
            var r = data[i];
            var isQR = r.type === 'QR Code';
            html.push('<tr>');
            html.push('<td>' + (i + 1) + '</td>');
            html.push('<td class="barcode-cell">' + this._escapeHtml(r.code) + '</td>');
            html.push('<td><span class="type-badge' + (isQR ? ' qr' : '') + '">' +
                this._escapeHtml(r.type) + '</span></td>');
            html.push('<td>' + this._escapeHtml(r.time) + '</td>');
            html.push('</tr>');
        }

        tbody.innerHTML = html.join('');
    };

    // ---- Search records (called on input) - already handled in render --------

    // ---- Export to CSV ------------------------------------------------------
    BarcodeScanner.prototype._exportCSV = function () {
        if (this.state.history.length === 0) {
            this._showToast('No records to export', 'error');
            return;
        }

        var rows = [['Barcode', 'Type', 'Timestamp']];
        for (var i = 0; i < this.state.history.length; i++) {
            var r = this.state.history[i];
            rows.push([r.code, r.type, r.time]);
        }

        // Build CSV string, properly escaping commas and quotes
        var csv = rows.map(function (row) {
            return row.map(function (cell) {
                var val = '' + cell;
                if (val.indexOf(',') !== -1 || val.indexOf('"') !== -1 || val.indexOf('\n') !== -1) {
                    val = '"' + val.replace(/"/g, '""') + '"';
                }
                return val;
            }).join(',');
        }).join('\n');

        // Add BOM for Excel compatibility
        var bom = '\uFEFF';
        var blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'barcode-history_' + Date.now() + '.csv';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);

        this._showToast('Exported ' + this.state.history.length + ' records', 'success');
    };

    // ---- Clear history ------------------------------------------------------
    BarcodeScanner.prototype._clearHistory = function () {
        if (this.state.history.length === 0) return;
        if (!confirm('Are you sure you want to clear all scan history?')) return;

        this.state.history = [];
        this.state.lastCode = null;
        this.state.lastTime = 0;
        this._renderHistory('');
        this.el.scanCount.textContent = 'Scans: 0';
        this._showToast('History cleared', 'info');
    };

    // ---- UI: set controls to loading state ----------------------------------
    BarcodeScanner.prototype._setControlsLoading = function () {
        this.el.start.disabled = true;
        this.el.start.innerHTML = '<span class="loading-spinner"></span> Starting...';
        this.el.stop.disabled = true;
        this.el.switchBtn.disabled = true;
        this.el.flashBtn.disabled = true;
    };

    // ---- UI: set controls to scanning state ---------------------------------
    BarcodeScanner.prototype._setControlsScanning = function () {
        this.el.start.disabled = true;
        this.el.start.innerHTML =
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> Start';
        this.el.stop.disabled = false;
        this.el.switchBtn.disabled = false;
        this.el.flashBtn.disabled = false;
    };

    // ---- UI: set controls to idle state -------------------------------------
    BarcodeScanner.prototype._setControlsIdle = function () {
        this.el.start.disabled = false;
        this.el.start.innerHTML =
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> Start';
        this.el.stop.disabled = true;
        this.el.switchBtn.disabled = true;
        this.el.flashBtn.disabled = true;
    };

    // ---- Toast notification -------------------------------------------------
    BarcodeScanner.prototype._showToast = function (msg, type) {
        var toast = this.el.toast;
        toast.textContent = msg;
        toast.className = 'toast ' + (type || 'info');
        // Force reflow
        void toast.offsetWidth;
        toast.classList.add('show');

        if (this._toastTimer) {
            clearTimeout(this._toastTimer);
        }

        this._toastTimer = setTimeout(function () {
            toast.classList.remove('show');
        }, 3500);
    };

    // ---- Sanitize string (basic XSS prevention) -----------------------------
    BarcodeScanner.prototype._sanitize = function (str) {
        if (typeof str !== 'string') return '';
        // Remove null bytes and control characters (allow tabs and newlines though rare in barcodes)
        return str.replace(/\0/g, '').replace(/[\x01-\x08\x0B\x0C\x0E-\x1F]/g, '');
    };

    // ---- Escape HTML entities -----------------------------------------------
    BarcodeScanner.prototype._escapeHtml = function (str) {
        if (typeof str !== 'string') return '';
        var map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return str.replace(/[&<>"']/g, function (m) { return map[m]; });
    };

    // ---- Initialize on DOM ready --------------------------------------------
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            new BarcodeScanner();
        });
    } else {
        new BarcodeScanner();
    }

})();
