import React, { useRef, useState, useEffect, useCallback } from 'react';

export interface Point {
    x: number;
    y: number;
}

interface SignaturePadProps {
    onClear?: () => void;
    onEnd?: (dataUrl: string, paths: Point[][]) => void;
    penColor?: string;
    baseWidth?: number;
}

const DEFAULT_PEN_COLOR = '#0a1f44';
const DEFAULT_BASE_WIDTH = 2.9;

const SignaturePad = React.forwardRef<
    { clear: () => void; isEmpty: () => boolean; toDataURL: () => string | null; getPaths: () => Point[][] },
    SignaturePadProps
>(({ onClear, onEnd, penColor = DEFAULT_PEN_COLOR, baseWidth = DEFAULT_BASE_WIDTH }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const [empty, setEmpty] = useState(true);

    // Store normalized signature paths so resizes preserve full precision
    const pathsRef = useRef<Point[][]>([]);
    const currentPathRef = useRef<Point[]>([]);
    const lastPointRef = useRef<{ x: number; y: number; time: number; width: number } | null>(null);
    const hasDrawnRef = useRef<boolean>(false);
    const dprRef = useRef<number>(2);

    const configureContext = useCallback((ctx: CanvasRenderingContext2D, dpr: number) => {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.strokeStyle = penColor;
        ctx.fillStyle = penColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = baseWidth;
    }, [penColor, baseWidth]);

    const drawNormalizedPath = useCallback((ctx: CanvasRenderingContext2D, path: Point[], cssW: number, cssH: number) => {
        if (path.length === 0) return;
        const pts = path.map((p) => ({ x: p.x * cssW, y: p.y * cssH }));
        ctx.fillStyle = penColor;
        ctx.strokeStyle = penColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = baseWidth;

        if (pts.length === 1) {
            ctx.beginPath();
            ctx.arc(pts[0].x, pts[0].y, baseWidth * 0.55, 0, Math.PI * 2);
            ctx.fill();
            return;
        }

        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
            const midX = (pts[i].x + pts[i + 1].x) / 2;
            const midY = (pts[i].y + pts[i + 1].y) / 2;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
    }, [penColor, baseWidth]);

    const resizeAndRedraw = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        // Always render at least 2x pixel density for razor-sharp PDF/screen precision
        const dpr = Math.max(window.devicePixelRatio || 1, 2);
        dprRef.current = dpr;
        const targetW = Math.round(rect.width * dpr);
        const targetH = Math.round(rect.height * dpr);

        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        configureContext(ctx, dpr);
        ctx.clearRect(0, 0, rect.width, rect.height);

        for (const path of pathsRef.current) {
            drawNormalizedPath(ctx, path, rect.width, rect.height);
        }
    }, [configureContext, drawNormalizedPath]);

    React.useImperativeHandle(ref, () => ({
        clear: () => {
            const canvas = canvasRef.current;
            if (canvas) {
                const rect = canvas.getBoundingClientRect();
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    configureContext(ctx, dprRef.current);
                    ctx.clearRect(0, 0, rect.width || canvas.width, rect.height || canvas.height);
                }
            }
            setEmpty(true);
            hasDrawnRef.current = false;
            pathsRef.current = [];
            currentPathRef.current = [];
            lastPointRef.current = null;
            if (onClear) onClear();
        },
        isEmpty: () => !hasDrawnRef.current && empty,
        toDataURL: () => {
            if ((!hasDrawnRef.current && empty) || !canvasRef.current) return null;
            return canvasRef.current.toDataURL('image/png');
        },
        getPaths: () => pathsRef.current,
    }));

    useEffect(() => {
        resizeAndRedraw();
        const canvas = canvasRef.current;
        if (!canvas || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => resizeAndRedraw());
        observer.observe(canvas);
        return () => observer.disconnect();
    }, [resizeAndRedraw]);

    const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        let clientX: number;
        let clientY: number;
        if ('touches' in e) {
            const touch = e.touches[0] || e.changedTouches[0];
            if (!touch) return null;
            clientX = touch.clientX;
            clientY = touch.clientY;
        } else {
            clientX = e.clientX;
            clientY = e.clientY;
        }
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
            x: clientX - rect.left,
            y: clientY - rect.top,
            rect,
        };
    };

    const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
        if ('touches' in e) {
            e.preventDefault();
        }
        const pt = getCanvasPoint(e);
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!pt || !canvas || !ctx) return;

        // Ensure canvas buffer matches current rendered box before first stroke
        const dpr = Math.max(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(pt.rect.width * dpr) || canvas.height !== Math.round(pt.rect.height * dpr)) {
            resizeAndRedraw();
        }

        configureContext(ctx, dprRef.current);
        setIsDrawing(true);
        setEmpty(false);
        hasDrawnRef.current = true;

        const normX = pt.x / pt.rect.width;
        const normY = pt.y / pt.rect.height;
        currentPathRef.current = [{ x: normX, y: normY }];
        lastPointRef.current = { x: pt.x, y: pt.y, time: performance.now(), width: baseWidth };

        // Crisp initial ink dot so taps and dots on "i"/"j" render cleanly
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, baseWidth * 0.55, 0, Math.PI * 2);
        ctx.fill();
    };

    const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
        if (!isDrawing) return;
        if ('touches' in e) {
            e.preventDefault();
        }
        const pt = getCanvasPoint(e);
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        const prev = lastPointRef.current;
        if (!pt || !canvas || !ctx || !prev) return;

        const dx = pt.x - prev.x;
        const dy = pt.y - prev.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.8) return;

        const now = performance.now();
        const dt = Math.max(now - prev.time, 1);
        const velocity = dist / dt;

        // Subtle fountain-pen taper: bold and solid on curves, crisp on quick flourishes
        const minW = Math.max(baseWidth * 0.78, 2.0);
        const maxW = baseWidth * 1.24;
        const targetW = Math.max(minW, Math.min(maxW, maxW - velocity * 0.55));
        const smoothedW = prev.width * 0.65 + targetW * 0.35;

        configureContext(ctx, dprRef.current);
        ctx.lineWidth = smoothedW;

        const midX = (prev.x + pt.x) / 2;
        const midY = (prev.y + pt.y) / 2;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();

        lastPointRef.current = { x: pt.x, y: pt.y, time: now, width: smoothedW };
        currentPathRef.current.push({
            x: pt.x / pt.rect.width,
            y: pt.y / pt.rect.height,
        });
    };

    const stopDrawing = () => {
        if (!isDrawing) return;
        if (currentPathRef.current.length > 0) {
            pathsRef.current.push([...currentPathRef.current]);
            currentPathRef.current = [];
        }
        lastPointRef.current = null;
        setIsDrawing(false);
        if (onEnd && canvasRef.current && hasDrawnRef.current) {
            onEnd(canvasRef.current.toDataURL('image/png'), pathsRef.current);
        }
    };

    return (
        <canvas
            ref={canvasRef}
            className="w-full h-full cursor-crosshair touch-none"
            onMouseDown={startDrawing}
            onMouseMove={draw}
            onMouseUp={stopDrawing}
            onMouseLeave={stopDrawing}
            onTouchStart={startDrawing}
            onTouchMove={draw}
            onTouchEnd={stopDrawing}
        />
    );
});

SignaturePad.displayName = 'SignaturePad';
export default SignaturePad;
