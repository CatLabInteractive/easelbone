define(
	[
		'easeljs',
		'CatLab/Easelbone/Utilities/DirtyFlag'
	],
	function (createjs, DirtyFlag) {

		var U200D = String.fromCharCode(0x200D);
		var UFE0Fg = /\uFE0F/g;
		var loadedImages = {};

		var emojiList = {};
		var emojiPlaceholder = '  ';

		var emojiListVersion = 0;
		var sortedGlobalKeys = null;

		function byLengthDesc(a, b) {
			return b.length - a.length;
		}

		function getGlobalSortedKeys() {
			if (sortedGlobalKeys === null) {
				sortedGlobalKeys = Object.keys(emojiList).sort(byLengthDesc);
			}
			return sortedGlobalKeys;
		}

		var Text = createjs.Text;

		function EmojiText(text, font, color) {
			this.Text_constructor(text, font, color);

			this._additionalEmojis = {};
			this._lastReplacedText = null;
			this._lastReplacedResult = null;

			this._sortedKeys = null;
			this._sortedKeysVersion = -1;

			this.snapToPixel = true;
		}

		EmojiText.setEmojis = function (aEmojis) {
			emojiList = aEmojis;
			emojiListVersion++;
			sortedGlobalKeys = null;
		};

		var p = createjs.extend(EmojiText, Text);

		p.setEmojis = function (aEmojis) {
			this._additionalEmojis = aEmojis;
			this._sortedKeys = null;
			this._lastReplacedText = null;
		};

		/**
		 * Sorted (longest first) list of all emoji keys applicable to this
		 * instance. Cached; rebuilt only when the emoji lists change.
		 * @returns {Array}
		 * @private
		 */
		p._getSortedEmojiKeys = function () {
			var hasAdditional = false;
			for (var k in this._additionalEmojis) {
				if (this._additionalEmojis.hasOwnProperty(k)) {
					hasAdditional = true;
					break;
				}
			}

			if (!hasAdditional) {
				return getGlobalSortedKeys();
			}

			if (this._sortedKeys !== null && this._sortedKeysVersion === emojiListVersion) {
				return this._sortedKeys;
			}

			var merged = Object.assign({}, emojiList, this._additionalEmojis);
			this._sortedKeys = Object.keys(merged).sort(byLengthDesc);
			this._sortedKeysVersion = emojiListVersion;
			return this._sortedKeys;
		};

		/**
		 * Draws multiline text.
		 * @method _drawText
		 * @param {CanvasRenderingContext2D} ctx
		 * @param {Object} o
		 * @param {Array} lines
		 * @return {Object}
		 * @protected
		 */
		p._drawText = function (ctx, o, lines) {
			var paint = !!ctx;
			if (!paint) {
				ctx = Text._workingContext;
				ctx.save();
				this._prepContext(ctx);
			}

			var lineHeight = this.lineHeight || this.getMeasuredLineHeight();
			var text = this._replaceEmojis(String(this.text));
			var maxW = 0, count = 0;
			var hardLines = text.split(/(?:\r\n|\r|\n)/);
			var charCount = 0;
			var hasWrap = this.lineWidth != null;
			var wrapLimit = this.lineWidth;

			// Where each line starts in the replaced text, so
			// getLineEmojiBounds can find a line's emoji after a measure.
			var lineStarts = this._lineStarts = [];

			for (var i = 0, l = hardLines.length; i < l; i++) {
				var str = hardLines[i];
				var w = null;

				if (hasWrap) {
					w = ctx.measureText(str).width;
					if (w > wrapLimit) {
						var words = this._splitWords(str);
						var wordWidths = new Array(words.length);
						for (var wi = 0; wi < words.length; wi++) {
							wordWidths[wi] = ctx.measureText(words[wi]).width;
						}
						str = words[0];
						w = wordWidths[0];

						for (var j = 1, jl = words.length; j < jl; j += 2) {
							var wordW = (wordWidths[j] || 0) + (wordWidths[j + 1] || 0);
							if (w + wordW > wrapLimit) {
								if (paint) {
									this._drawLineWithEmoji(ctx, str, count * lineHeight, charCount, lineHeight);
								}
								lineStarts.push(charCount);
								charCount += str.length + 1;
								if (lines) lines.push(str);
								if (w > maxW) maxW = w;
								str = words[j + 1] || "";
								w = wordWidths[j + 1] || 0;
								count++;
							} else {
								str += words[j] + (words[j + 1] || "");
								w += wordW;
							}
						}
					}
				}

				var lineW;
				lineStarts.push(charCount);
				if (paint) {
					lineW = this._drawLineWithEmoji(ctx, str, count * lineHeight, charCount, lineHeight);
				} else {
					// When not painting, reuse computed width if available, else measure once.
					lineW = (w == null) ? ctx.measureText(str).width : w;
				}

				charCount += str.length + 1;
				if (lines) lines.push(str);
				if (lineW > maxW) maxW = lineW;
				count++;
			}

			if (o) {
				o.width = maxW;
				o.height = count * lineHeight;
			}
			if (!paint) ctx.restore();
			return o;
		};

		// Returns measured line width to avoid re-measuring in caller.
		p._drawLineWithEmoji = function (ctx, str, y, charCount, lineHeight) {
			// Draw base text
			this._drawTextLine(ctx, str, y);

			if (this._emoji.length === 0) {
				// Still compute width once for alignment/maxW reuse by caller.
				return ctx.measureText(str).width;
			}

			var strW = ctx.measureText(str).width;
			var alignOffset = Text.H_OFFSETS[this.textAlign || "left"];

			for (var e = 0; e < this._emoji.length; e++) {
				var entry = this._emoji[e];
				if (
					entry.index >= charCount &&
					entry.index < (charCount + str.length)
				) {
					this._drawEmoji(
						ctx,
						entry.data,
						strW * alignOffset + ctx.measureText(str.substring(0, entry.index - charCount)).width,
						y,
						lineHeight
					);
				}
			}

			return strW;
		};

		/**
		 * The height of an emoji image as a share of the line box.
		 * @type {number}
		 */
		EmojiText.EMOJI_LINE_FRACTION = 0.9;

		/**
		 * Draw one emoji image over its placeholder.
		 *
		 * The image is sized from the line box (EMOJI_LINE_FRACTION of its
		 * height, width per the sprite's aspect ratio) and centred on the
		 * placeholder horizontally and on the line box vertically. BigText
		 * centres the text's ink in its space (or, for a line with no ink,
		 * the line box itself), so a centred image lands where the text
		 * does, and an image never taller than the line never leaves the
		 * space BigText fitted the text into.
		 *
		 * It used to be as wide as the platform's emoji glyph and hang from
		 * the bottom of the line box: on an iPhone that glyph is wider than
		 * the line is tall, so the image rose above the line (and out of its
		 * box). The fonts' manual offsets, which pushed every line down,
		 * hid that until they went away.
		 *
		 * @param {CanvasRenderingContext2D} ctx
		 * @param emoji
		 * @param {number} x the placeholder's left edge
		 * @param {number} y the line box's top
		 * @param {number} lineHeight
		 * @private
		 */
		p._drawEmoji = function (ctx, emoji, x, y, lineHeight) {
			if (!emoji.src) {
				return;
			}

			this._getEmojiImage(emoji, lineHeight * EmojiText.EMOJI_LINE_FRACTION, function (img) {
				var box = this._emojiBox(ctx, img, x, lineHeight);

				ctx.drawImage(
					img,
					0, 0,
					img.width, img.height,
					box.left,
					y + box.top,
					box.right - box.left,
					box.bottom - box.top
				);
			}.bind(this));
		};

		/**
		 * Where an emoji image lands: horizontally from the left edge `x`
		 * of its placeholder, vertically from the top of its line box.
		 * Without a loaded image it is the placeholder's width.
		 * @param {CanvasRenderingContext2D} ctx context with the text's font
		 * @param {HTMLImageElement|null} img
		 * @param {number} x
		 * @param {number} lineHeight
		 * @returns {{left: number, right: number, top: number, bottom: number}}
		 * @private
		 */
		p._emojiBox = function (ctx, img, x, lineHeight) {
			// Measured per font: one context draws texts of many sizes.
			if (ctx._emojiMetricsFont !== ctx.font) {
				ctx._emojiMetricsFont = ctx.font;
				ctx._emojiSpacerWidth = ctx.measureText(emojiPlaceholder).width;
			}

			var spacerWidth = ctx._emojiSpacerWidth;
			var targetHeight = lineHeight * EmojiText.EMOJI_LINE_FRACTION;
			var targetWidth = (img && img.height) ? targetHeight * (img.width / img.height) : spacerWidth;
			var left = x + ((spacerWidth - targetWidth) / 2);
			var top = (lineHeight - targetHeight) / 2;

			return {
				'left': left,
				'right': left + targetWidth,
				'top': top,
				'bottom': top + targetHeight
			};
		};

		/**
		 * The box the emoji images of one line cover, for BigText's ink fit:
		 * a placeholder is blank space to measureText, so without this a
		 * flag in front of a name was left out and the name alone was
		 * centred (pushing the flag out of its box).
		 *
		 * Valid after a measure (getMetrics) of the current text.
		 * @param {CanvasRenderingContext2D} ctx context with the text's font, textAlign 'left'
		 * @param {number} lineIndex
		 * @param {string} line the line as getMetrics returned it
		 * @param {number} lineHeight
		 * @returns {{left: number, right: number, top: number, bottom: number}|null}
		 *          left/right from the line's left edge, top/bottom from the
		 *          line box's top; null when the line has no emoji.
		 */
		p.getLineEmojiBounds = function (ctx, lineIndex, line, lineHeight) {
			if (!this._emoji || this._emoji.length === 0 || !this._lineStarts) {
				return null;
			}

			var start = this._lineStarts[lineIndex];
			if (typeof start === 'undefined') {
				return null;
			}

			var bounds = null;
			for (var e = 0; e < this._emoji.length; e++) {
				var entry = this._emoji[e];
				if (entry.index < start || entry.index >= start + line.length || !entry.data.src) {
					continue;
				}

				var img = loadedImages[entry.data.src];
				if (!img || !img.complete || img.naturalHeight === 0) {
					img = null;
				}

				var x = ctx.measureText(line.substring(0, entry.index - start)).width;
				var box = this._emojiBox(ctx, img, x, lineHeight);
				if (bounds === null) {
					bounds = box;
				} else {
					bounds.left = Math.min(bounds.left, box.left);
					bounds.right = Math.max(bounds.right, box.right);
					bounds.top = Math.min(bounds.top, box.top);
					bounds.bottom = Math.max(bounds.bottom, box.bottom);
				}
			}

			return bounds;
		};

		/**
		 * Split string into words
		 * @param {string} str
		 * @returns {Array}
		 * @private
		 */
		p._splitWords = function (str) {
			// originally the string was split on \s, but we don't want to break on non breaking spaces
			// \s is: /(\f\n\r\t\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff)/
			// we are removing no-break space u00a0
			// we are also removing \2003 (emspace) as we use that to replace the emojis)
			return str.split(/([ \f\n\r\t\v\u1680\u2000-\u2002\u2004-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff])/);
		};

		// JavaScript
		p._replaceEmojis = function (text) {
			if (this._lastReplacedText === text) {
				return this._lastReplacedResult;
			}

			this._lastReplacedText = text;
			this._emoji = [];

			var emojiKeys = this._getSortedEmojiKeys();

			var replacedText = '';
			var outputIndex = 0;
			var i = 0;

			while (i < text.length) {
				var matched = false;

				for (var k = 0; k < emojiKeys.length; k++) {
					var emoji = emojiKeys[k];
					if (text.substr(i, emoji.length) === emoji) {
						var replaced = this._replaceEmoji(emoji);
						if (replaced) {
							this._emoji.push({ index: outputIndex, data: replaced });
							replacedText += replaced.replacement;
							outputIndex += replaced.replacement.length;
							i += emoji.length;
							matched = true;
							break;
						}
					}
				}

				if (!matched) {
					replacedText += text[i];
					outputIndex++;
					i++;
				}
			}

			this._lastReplacedResult = replacedText;
			return replacedText;
		};

		/**
		 * @param emoji
		 * @returns {string}|false
		 * @private
		 */
		p._replaceEmoji = function (emoji) {

			var name = emoji;
			if (
				typeof (emojiList[name]) === 'undefined' &&
				typeof (this._additionalEmojis[name]) === 'undefined'
			) {
				return false;
			} else if (emojiList[name]) {
				return {
					replacement: emojiPlaceholder,
					src: emojiList[name]
				};
			} else if (this._additionalEmojis[name]) {
				return {
					replacement: emojiPlaceholder,
					src: this._additionalEmojis[name]
				};
			}

			throw "Emoji not found: " + name;
		};

		/**
		 * @param emoji
		 * @param desiredWidth
		 * @param callback
		 * @private
		 */
		p._getEmojiImage = function (emoji, desiredWidth, callback) {

			if (typeof (loadedImages[emoji.src]) !== 'undefined') {
				if (loadedImages[emoji.src].complete && loadedImages[emoji.src].naturalHeight !== 0) {
					callback(loadedImages[emoji.src]);
				} else {
					loadedImages[emoji.src].addEventListener('load', function () {
						this._requestRedraw();
					}.bind(this));
				}

				return;
			}

			var img = new Image();
			img.crossOrigin = 'anonymous';
			loadedImages[emoji.src] = img;

			img.src = emoji.src;

			img.addEventListener('load', function () {
				this._requestRedraw();
			}.bind(this));

			img.addEventListener('error', function () {
				delete loadedImages[emoji.src];
			});
		};

		p._requestRedraw = function () {
			this._redrawRequested = true;
			DirtyFlag.invalidate();
		};

		return createjs.promote(EmojiText, "Text");
	}
);
