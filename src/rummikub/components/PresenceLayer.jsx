import React, {useEffect, useRef} from 'react';
import {stringToColor} from '../util';
import {normalizeCursorPoint} from '../presence/protocol.js';

// Overlay that draws the other players' cursors (pointer dot + nickname pill in the
// player's avatar colour) and publishes this player's pointer position.
//
// It is a sibling of the grids inside .board-frame, absolutely positioned over the
// cell grid, pointer-events: none, and never an ancestor of .tile-drag-layer (see the
// positioning rules at the top of theme.css). Cursor updates mutate DOM nodes inside
// one requestAnimationFrame — the board itself does not re-render at 20 Hz.
const PresenceLayer = function ({containerRef, api, localDrag}) {
    const layerRef = useRef(null);
    const nodesRef = useRef(new Map());
    const frameRef = useRef(0);
    const peersRef = useRef([]);

    // Publish this player's drag preview (and its end) to the other players.
    useEffect(() => {
        if (api) api.publishDrag(localDrag);
    }, [api, localDrag]);

    // Remote cursors, applied imperatively.
    useEffect(() => {
        if (!api) return;
        const flush = () => {
            frameRef.current = 0;
            const layer = layerRef.current;
            if (!layer) return;
            const alive = new Set();
            for (const peer of peersRef.current) {
                const pid = String(peer.playerID);
                alive.add(pid);
                let entry = nodesRef.current.get(pid);
                if (!entry) {
                    const color = stringToColor(peer.name || pid);
                    const node = document.createElement('div');
                    node.className = 'presence-cursor';
                    const dot = document.createElement('span');
                    dot.className = 'presence-dot';
                    dot.style.background = color;
                    const label = document.createElement('span');
                    label.className = 'presence-name';
                    // textContent, never innerHTML: names are user input.
                    label.textContent = peer.name || `Player ${pid}`;
                    label.style.background = color;
                    node.appendChild(dot);
                    node.appendChild(label);
                    layer.appendChild(node);
                    entry = {node, dot, label, color};
                    nodesRef.current.set(pid, entry);
                }
                const displayName = peer.name || `Player ${pid}`;
                if (entry.label.textContent !== displayName) {
                    // The name can arrive after the first cursor message (join/state
                    // ordering): keep the pill text and the avatar colour in sync.
                    entry.label.textContent = displayName;
                    entry.color = stringToColor(peer.name || pid);
                    entry.dot.style.background = entry.color;
                    entry.label.style.background = entry.color;
                }
                const cursor = peer.cursor;
                if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
                    entry.node.style.left = `${(cursor.x * 100).toFixed(2)}%`;
                    entry.node.style.top = `${(cursor.y * 100).toFixed(2)}%`;
                    entry.node.style.visibility = 'visible';
                } else {
                    entry.node.style.visibility = 'hidden';
                }
            }
            for (const [pid, entry] of [...nodesRef.current]) {
                if (!alive.has(pid)) {
                    entry.node.remove();
                    nodesRef.current.delete(pid);
                }
            }
        };
        const unsubscribe = api.subscribeCursors((peers) => {
            peersRef.current = peers;
            if (!frameRef.current) frameRef.current = requestAnimationFrame(flush);
        });
        return () => {
            unsubscribe();
            if (frameRef.current) cancelAnimationFrame(frameRef.current);
            frameRef.current = 0;
            for (const [, entry] of nodesRef.current) entry.node.remove();
            nodesRef.current.clear();
        };
    }, [api]);

    // Publish the pointer position while it is over the board. The overlay's own rect
    // is the cell-grid area, so it doubles as the normalisation rect.
    useEffect(() => {
        const el = containerRef?.current;
        if (!el || !api) return;
        let raf = 0;
        let last = null;
        const flush = () => {
            raf = 0;
            const layer = layerRef.current;
            if (!layer) return;
            const rect = layer.getBoundingClientRect();
            api.publishCursor(last ? normalizeCursorPoint(last.x, last.y, rect) : null);
        };
        const onMove = (e) => {
            last = {x: e.clientX, y: e.clientY};
            if (!raf) raf = requestAnimationFrame(flush);
        };
        const onLeave = () => {
            last = null;
            if (raf) {
                cancelAnimationFrame(raf);
                raf = 0;
            }
            api.publishCursor(null);
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerleave', onLeave);
        return () => {
            el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerleave', onLeave);
            if (raf) cancelAnimationFrame(raf);
        };
    }, [api, containerRef]);

    return <div className="presence-layer" ref={layerRef}/>;
};

export default PresenceLayer;
