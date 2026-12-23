import { useEffect, useState } from 'react';
import type { ExperimentInfo } from '../core/types';
import { getGelImage, getThumb, saveThumb } from '../storage/db';

const THUMB_SIZE = 480;

async function shrink(url: string): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const k = Math.min(1, THUMB_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

/** Thumbnails are made one at a time: each one needs its whole gel image decoded. */
let queue: Promise<unknown> = Promise.resolve();

async function thumbnail(id: string, wanted: () => boolean): Promise<string | undefined> {
  const { url, rev } = await getThumb(id);
  if (url) return url;
  const made = queue.then(async () => {
    if (!wanted()) return undefined;
    const gel = await getGelImage(id);
    if (!gel) return undefined;
    const small = await shrink(gel);
    // It can be made again: failing to keep it (full disk) does not matter.
    await saveThumb(id, rev, small).catch(() => {});
    return small;
  });
  queue = made.catch(() => {});
  return made;
}

/** Small picture of an experiment's gel, made the first time it is shown. */
export function Thumbnail({ experiment }: { experiment: ExperimentInfo }) {
  const { id, updatedAt } = experiment;
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let alive = true;
    thumbnail(id, () => alive).then(
      (u) => alive && setUrl(u),
      () => {}, // Without a picture the experiment can still be opened.
    );
    return () => {
      alive = false;
    };
  }, [id, updatedAt]);
  return url ? <img src={url} alt="" /> : null;
}
