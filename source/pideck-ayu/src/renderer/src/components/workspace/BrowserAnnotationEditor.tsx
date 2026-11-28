import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Crop, Pencil, RotateCcw, X } from "lucide-react";
import { Button } from "../ui-shadcn/button";
import { t } from "../../i18n";
import { capturePoint, selectionRect, type PreviewPoint, type PreviewRect } from "../../utils/browserPreview";

type Stroke = PreviewPoint[];

/** Edits a frozen local screenshot, never injects annotation code into the untrusted page. */
export function BrowserAnnotationEditor(props: { dataUrl: string; source: string; canAdd: boolean; busy?: boolean; onAdd: (dataUrl: string, cropped: boolean, area: PreviewRect) => Promise<void>; onClose: () => void }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement | null>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [mode, setMode] = useState<"select" | "draw">("select");
	const [selection, setSelection] = useState<PreviewRect | null>(null);
	const [strokes, setStrokes] = useState<Stroke[]>([]);
	const [draftStroke, setDraftStroke] = useState<Stroke>([]);
	const gestureRef = useRef<{ pointerId: number; mode: "select" | "draw"; points: Stroke } | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		let disposed = false;
		const image = new Image();
		image.onload = () => {
			if (disposed) return;
			imageRef.current = image;
			setSize({ width: image.naturalWidth, height: image.naturalHeight });
		};
		image.onerror = () => {
			if (!disposed) setError(t("browserPreview.captureFailed"));
		};
		image.src = props.dataUrl;
		return () => {
			disposed = true;
			imageRef.current = null;
			gestureRef.current = null;
		};
	}, [props.dataUrl]);

	const draw = (canvas: HTMLCanvasElement, includeSelection: boolean) => {
		const context = canvas.getContext("2d");
		const image = imageRef.current;
		if (!context || !image) return;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(image, 0, 0);
		context.strokeStyle = "#e11d48";
		context.lineWidth = Math.max(3, size.width / 300);
		context.lineCap = "round";
		context.lineJoin = "round";
		for (const points of [...strokes, draftStroke]) {
			if (!points.length) continue;
			context.beginPath();
			context.moveTo(points[0].x, points[0].y);
			for (const point of points.slice(1)) context.lineTo(point.x, point.y);
			context.stroke();
		}
		if (includeSelection && selection) {
			context.fillStyle = "rgba(14, 165, 233, 0.1)";
			context.fillRect(selection.x, selection.y, selection.width, selection.height);
			context.strokeStyle = "#0284c7";
			context.setLineDash([8, 5]);
			context.strokeRect(selection.x, selection.y, selection.width, selection.height);
			context.setLineDash([]);
		}
	};

	useEffect(() => {
		if (canvasRef.current && size.width) draw(canvasRef.current, true);
	}, [size, strokes, draftStroke, selection]);
	const pointOf = (event: PointerEvent<HTMLCanvasElement>) => capturePoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect(), size);
	const begin = (event: PointerEvent<HTMLCanvasElement>) => {
		if (event.button !== 0 || gestureRef.current || !size.width) return;
		event.preventDefault();
		const point = pointOf(event);
		gestureRef.current = { pointerId: event.pointerId, mode, points: [point] };
		event.currentTarget.setPointerCapture(event.pointerId);
		if (mode === "select") setSelection(null);
		else setDraftStroke([point]);
	};
	const move = (event: PointerEvent<HTMLCanvasElement>) => {
		const gesture = gestureRef.current;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		const point = pointOf(event);
		if (gesture.mode === "select") setSelection(selectionRect(gesture.points[0], point, size));
		else if (gesture.points.length < 5000) {
			gesture.points.push(point);
			setDraftStroke([...gesture.points]);
		}
	};
	const finish = (event: PointerEvent<HTMLCanvasElement>) => {
		const gesture = gestureRef.current;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		move(event);
		if (gesture.mode === "draw") setStrokes((current) => [...current.slice(-99), [...gesture.points]]);
		gestureRef.current = null;
		setDraftStroke([]);
		if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
	};
	const add = () => {
		if (!size.width || !props.canAdd || props.busy) return;
		const full = document.createElement("canvas");
		full.width = size.width;
		full.height = size.height;
		draw(full, false);
		const area = selection ?? { x: 0, y: 0, ...size };
		const scale = Math.min(1, 2000 / Math.max(area.width, area.height));
		const output = document.createElement("canvas");
		output.width = Math.max(1, Math.round(area.width * scale));
		output.height = Math.max(1, Math.round(area.height * scale));
		output.getContext("2d")?.drawImage(full, area.x, area.y, area.width, area.height, 0, 0, output.width, output.height);
		void props.onAdd(output.toDataURL("image/png"), Boolean(selection), { x: area.x / size.width, y: area.y / size.height, width: area.width / size.width, height: area.height / size.height });
	};

	return (
		<section className="absolute inset-0 z-20 flex min-h-0 flex-col bg-background" aria-label={t("browserPreview.annotate")}>
			<div className="flex flex-wrap items-center gap-1 border-b p-2">
				<Button size="sm" variant={mode === "select" ? "secondary" : "ghost"} onClick={() => setMode("select")}>
					<Crop size={14} />
					{t("browserPreview.select")}
				</Button>
				<Button size="sm" variant={mode === "draw" ? "secondary" : "ghost"} onClick={() => setMode("draw")}>
					<Pencil size={14} />
					{t("browserPreview.draw")}
				</Button>
				<Button
					size="icon-sm"
					variant="ghost"
					title={t("browserPreview.reset")}
					aria-label={t("browserPreview.reset")}
					onClick={() => {
						setStrokes([]);
						setDraftStroke([]);
						setSelection(null);
						gestureRef.current = null;
					}}
				>
					<RotateCcw size={14} />
				</Button>
				<Button size="icon-sm" variant="ghost" className="ml-auto" title={t("common.close")} aria-label={t("common.close")} onClick={props.onClose}>
					<X size={14} />
				</Button>
			</div>
			<p className="shrink-0 break-all px-3 py-2 text-xs text-muted-foreground" title={props.source}>
				{props.source}
			</p>
			<div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-2">
				{error ? (
					<p role="alert">{error}</p>
				) : (
					<canvas
						ref={canvasRef}
						width={size.width}
						height={size.height}
						className="mx-auto block h-auto max-w-full touch-none cursor-crosshair"
						onPointerDown={begin}
						onPointerMove={move}
						onPointerUp={finish}
						onPointerCancel={() => {
							gestureRef.current = null;
							setDraftStroke([]);
						}}
					/>
				)}
			</div>
			<div className="shrink-0 space-y-2 border-t p-3">
				<p className="text-xs text-muted-foreground">{props.canAdd ? t("browserPreview.sendHint") : t("browserPreview.targetChanged")}</p>
				<Button className="w-full" disabled={props.busy || !props.canAdd || !size.width || Boolean(error)} onClick={add}>
					{props.busy ? t("browserPreview.extracting") : selection ? t("browserPreview.addRegion") : t("browserPreview.addScreenshot")}
				</Button>
			</div>
		</section>
	);
}
