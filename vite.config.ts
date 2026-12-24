import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Multi-page Vite app — each sub-tool is a separate HTML entry point
export default defineConfig({
    plugins: [react()],
    server: {
        port: 3000,
        open: true,
    },
    resolve: {
        dedupe: ['react', 'react-dom'],
        alias: {
            '@': path.resolve(__dirname, '.'),
        },
    },
    build: {
        rollupOptions: {
            input: {
                // Dashboard homepage
                main: path.resolve(__dirname, 'index.html'),
                // Sub-tools
                patternGenerator: path.resolve(__dirname, 'diy-pattern-generator/index.html'),
                imageResizer: path.resolve(__dirname, 'image-ultra-resizer/index.html'),
                collageStudio: path.resolve(__dirname, 'collage-studio/index.html'),
                presentHelper: path.resolve(__dirname, 'present-helper/index.html'),
                instaLayoutPlanner: path.resolve(__dirname, 'instalayout-planner/index.html'),
                gifMaker: path.resolve(__dirname, 'gif-maker/index.html'),
                stlViewer: path.resolve(__dirname, 'stl-viewer/index.html'),
                pixelStudio: path.resolve(__dirname, '90s-retro-pixel-studio/index.html'),
                paperPoster: path.resolve(__dirname, 'paper-poster/index.html'),
                holoEffect: path.resolve(__dirname, 'holo-effect/index.html'),
                colorPalette: path.resolve(__dirname, 'color-palette/index.html'),
                qrStudio: path.resolve(__dirname, 'qr-studio/index.html'),
                witchSymbols: path.resolve(__dirname, 'witch-symbols/index.html'),
            },
        },
    },
});
