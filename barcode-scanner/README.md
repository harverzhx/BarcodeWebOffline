# Barcode Scanner System

A complete, production-ready web-based barcode scanner that runs entirely in the browser. No server required.

## Supported Barcode Types

- Code 128
- Code 39
- EAN-13
- EAN-8
- UPC-A / UPC-E
- QR Code

## Files

| File | Purpose |
|---|---|
| `index.html` | Main HTML page with dashboard UI |
| `style.css` | Responsive stylesheet (dark theme, mobile-first) |
| `app.js` | All application logic (scanner, camera, history, export) |

## How It Works

1. **index.html** - Loads the UI structure, Quagga (1D barcode engine) and jsQR (QR engine) from CDNs, and the local app.js.
2. **style.css** - Provides a dark responsive theme optimized for mobile use, with camera viewport overlay, scan line animation, and history table styling.
3. **app.js** - Manages the complete lifecycle: camera access via getUserMedia, Quagga for 1D barcode detection, jsQR for QR detection via periodic canvas snapshots, duplicate prevention, beep feedback, scan history with search/export/clear, and error handling.

## Installation & Usage

1. **Clone or download** these three files into the same folder.
2. **Serve the folder** with any HTTP server (required for camera access):

   **Python 3:**
   ```
   python -m http.server 8080
   ```

   **Python 2:**
   ```
   python -m SimpleHTTPServer 8080
   ```

   **Node.js (npx):**
   ```
   npx serve .
   ```

   **VS Code:** Right-click `index.html` -> Open with Live Server

3. **Open** `http://localhost:8080` in a modern browser.
4. Click **Start Camera** and grant camera permission.
5. Point the camera at a barcode or QR code. Detection is automatic.

## Browser Compatibility

- Chrome 55+
- Edge 15+
- Firefox 52+
- Safari 11+
- Android Chrome
- iOS Safari (11+)
- Samsung Internet

## Notes

- Requires **HTTPS** or **localhost** (camera access restriction).
- Torch/Flashlight requires a device with a flash LED next to the camera.
- On iOS Safari, the flashlight toggle works only on the rear camera.
- The app uses two detection engines in parallel: Quagga (1D barcodes) and jsQR (QR codes).
