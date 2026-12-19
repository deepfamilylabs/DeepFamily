import React from "react";
import { TokenThumbnail } from "../../person";
import { getGenderColor } from "./nodeColors";
import { getFamilyTreeNodeTheme } from "./nodeTheme";

export interface NodeCardProps {
  w: number;
  h: number;
  minted: boolean;
  avatarTokenId?: string;
  selected: boolean;
  hover: boolean;
  versionText: string;
  titleText?: string;
  gender?: number;
  birthPlace?: string;
  birthDateText?: string;
  shortHashText: string;
  endorsementCount?: number | string;
  totalVersions?: number; // Total number of versions for this person
  onEndorseClick?: () => void;
  themeName?: string;
}

const PADDING_X = 12;
const TITLE_START_Y = 26;
const TITLE_LINE_H = 18;
const BODY_LINE_H = 16;
const BODY_LINE_GAP = 4;
const FOOTER_BADGE_H = 16;
const FOOTER_PADDING = 12;
const GENDER_DOT_R = 4;
const MAX_AVATAR_SIZE = 40;

function buildStarPath(cx: number, cy: number, spikes = 5, outerR = 6.5, innerR = 3.5): string {
  const step = Math.PI / spikes;
  let rot = -Math.PI / 2;
  let path = "";
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(rot) * r;
    const y = cy + Math.sin(rot) * r;
    path += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
    rot += step;
  }
  path += " Z";
  return path;
}

export default function NodeCard(props: NodeCardProps) {
  const {
    w,
    h,
    minted,
    avatarTokenId,
    selected,
    hover,
    versionText,
    titleText,
    gender,
    birthPlace,
    birthDateText,
    shortHashText,
    endorsementCount,
    totalVersions,
    onEndorseClick,
    themeName,
  } = props;

  // Only show badge when totalVersions is explicitly passed (deduplicate mode) and > 1
  const hasMultipleVersions = typeof totalVersions === "number" && totalVersions > 1;

  const theme = getFamilyTreeNodeTheme({ minted, selected, themeName });
  const baseRect = theme.baseShapeClass;
  const hoverStroke = !selected && hover ? "stroke-blue-500 dark:stroke-blue-400" : "";
  const cardShadow = hover ? "shadow-lg" : "shadow-md";

  const hasTitle = Boolean(titleText);

  const genderClass = getGenderColor(gender, "SVG_FILL");

  // Bottom-up layout to avoid collision when card height is reduced.
  // Hash stays at bottom-left; birth date sits above hash; birth place sits above date.
  const footerHashY = h - FOOTER_PADDING - 2;
  const bodyY2 = footerHashY - (BODY_LINE_H + BODY_LINE_GAP); // birth date
  const bodyY1 = bodyY2 - (BODY_LINE_H + BODY_LINE_GAP); // birth place
  // Wide graph cards leave a column for the image. Narrow tree cards use the
  // space between the name and the first visible date or place.
  const wide = w >= 168;
  const artworkTop = wide ? 18 : 36;
  const firstFactY = birthPlace ? bodyY1 : birthDateText ? bodyY2 : footerHashY;
  const artworkBottom = wide ? h - FOOTER_PADDING - FOOTER_BADGE_H : firstFactY - BODY_LINE_H;
  const artworkSize = Math.min(MAX_AVATAR_SIZE, artworkBottom - artworkTop);
  const artworkY = artworkTop + (artworkBottom - artworkTop - artworkSize) / 2;
  const showArtwork = minted && avatarTokenId && artworkSize > 0;
  const textX = PADDING_X + (showArtwork && wide ? artworkSize + 10 : 0);
  const innerWidth = w - textX - PADDING_X;

  return (
    <>
      <rect
        width={w}
        height={h}
        rx={12}
        ry={12}
        className={`${baseRect} ${hoverStroke} ${cardShadow} transition-colors transition-shadow`}
        strokeWidth={theme.baseShapeStrokeWidth}
      />
      <rect
        width={w}
        height={h}
        rx={12}
        ry={12}
        fill="url(#cardGlossGrad)"
        className="dark:opacity-0"
      />

      {/* Multi-version badge: background bar at top with rounded corners */}
      {hasMultipleVersions && (
        <>
          {/* Light blue background bar at top with rounded corners - fits inside card */}
          <path
            d={`M 1 12 Q 1 1 12 1 L ${w - 12} 1 Q ${w - 1} 1 ${w - 1} 12 L ${w - 1} 12 L 1 12 Z`}
            className={`${minted ? "fill-sky-500/20 dark:fill-sky-500/20" : selected ? "fill-blue-500/20 dark:fill-blue-500/20" : "fill-cyan-500/20 dark:fill-cyan-500/20"}`}
          />
        </>
      )}

      {/* Version display at top-right corner */}
      <text className="font-mono">
        <tspan
          x={w - 7}
          y={8}
          textAnchor="end"
          dominantBaseline="middle"
          className={`text-[10px] ${theme.versionText.svg}`}
        >
          {hasMultipleVersions ? `T${totalVersions}:${versionText}` : versionText}
        </tspan>
      </text>

      {/* Gender dot (top-left corner) */}
      <circle cx={9} cy={7} r={GENDER_DOT_R} className={genderClass} />

      {showArtwork && (
        <foreignObject
          x={wide ? PADDING_X : (w - artworkSize) / 2}
          y={artworkY}
          width={artworkSize}
          height={artworkSize}
          pointerEvents="none"
        >
          <TokenThumbnail hasAvatar tokenId={avatarTokenId} className="size-full" />
        </foreignObject>
      )}

      {/* Title */}
      {hasTitle && (
        <foreignObject
          x={textX}
          y={TITLE_START_Y - TITLE_LINE_H + 4}
          width={innerWidth}
          height={TITLE_LINE_H + 4}
          pointerEvents="none"
        >
          <div
            className={`font-medium text-[15px] leading-[18px] ${theme.titleText.html} overflow-hidden text-ellipsis whitespace-nowrap`}
          >
            {titleText}
          </div>
        </foreignObject>
      )}

      {/* Additional NFT information */}
      {minted && (birthPlace || birthDateText) && (
        <>
          {birthPlace && (
            <foreignObject
              x={textX}
              y={bodyY1 - BODY_LINE_H + 2}
              width={innerWidth}
              height={BODY_LINE_H + 2}
              pointerEvents="none"
            >
              <div
                className={`font-sans text-[12px] leading-[16px] ${theme.infoText.html} overflow-hidden text-ellipsis whitespace-nowrap`}
              >
                {birthPlace}
              </div>
            </foreignObject>
          )}
          {birthDateText && (
            <text className="font-sans">
              <tspan x={textX} y={bodyY2} className={`text-[12px] ${theme.infoText.svg}`}>
                {birthDateText}
              </tspan>
            </text>
          )}
        </>
      )}

      {/* Bottom: left short hash + right star endorsement */}
      <text className="font-mono">
        <tspan
          x={PADDING_X}
          y={h - FOOTER_PADDING - 2}
          className={`text-[12px] ${theme.shortHashText.svg}`}
        >
          {shortHashText}
        </tspan>
      </text>
      {endorsementCount !== undefined &&
        (() => {
          const txt = String(endorsementCount);
          const badgeW = Math.max(24, 12 + txt.length * 7);
          const x = w - badgeW - (FOOTER_PADDING - 2);
          const y = h - FOOTER_PADDING - FOOTER_BADGE_H;
          const cx = x + 8;
          const cy = y + FOOTER_BADGE_H / 2;
          const starPath = buildStarPath(cx, cy);
          return (
            <g
              onClick={(e) => {
                e.stopPropagation();
                onEndorseClick?.();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              className="cursor-pointer"
            >
              <rect
                x={x}
                y={y}
                width={badgeW}
                height={FOOTER_BADGE_H}
                rx={8}
                ry={8}
                className={`${theme.endorseBadgeBgClass} stroke-transparent`}
              />
              <path d={starPath} className={theme.endorseStarClass} />
              <text className="font-mono pointer-events-none">
                <tspan
                  x={x + 8 + 8}
                  y={y + 12}
                  textAnchor="start"
                  className={`text-[12px] ${theme.endorseCountText.svg}`}
                >
                  {txt}
                </tspan>
              </text>
            </g>
          );
        })()}
    </>
  );
}
