package com.filo.app.ui

import kotlin.math.roundToInt
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.indication
import androidx.compose.foundation.focusable
import androidx.compose.foundation.LocalIndication
import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

// The web's `<input type="color">` default and iOS `TagsScreen`'s.
private const val DEFAULT_TAG_COLOR = 0xFF3B82F6

/**
 * Picks a tag color by eye, as the web's color input and iOS `ColorPicker`
 * do: a saturation/brightness square over a hue bar. The hex field beside
 * the swatch stays for typing an exact value.
 */
@Composable
fun FiloColorPickerDialog(initial: String?, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val start = remember(initial) {
        FloatArray(3).also {
            val argb = initial?.let(::parseTagColor)?.toArgb() ?: DEFAULT_TAG_COLOR.toInt()
            android.graphics.Color.colorToHSV(argb, it)
        }
    }
    var hue by remember { mutableFloatStateOf(start[0]) }
    var saturation by remember { mutableFloatStateOf(start[1]) }
    var brightness by remember { mutableFloatStateOf(start[2]) }
    val colors = Filo.colors
    val shape = RoundedCornerShape(Filo.Radius)
    val label = tr("色")

    val squareSource = remember { MutableInteractionSource() }
    val hueSource = remember { MutableInteractionSource() }
    val squareState = trf("彩度 %1\$d%%、明るさ %2\$d%%", (saturation * 100).roundToInt(), (brightness * 100).roundToInt())
    val squareActions = listOf(
        CustomAccessibilityAction(tr("彩度を上げる")) { saturation = (saturation + 0.1f).coerceAtMost(1f); true },
        CustomAccessibilityAction(tr("彩度を下げる")) { saturation = (saturation - 0.1f).coerceAtLeast(0f); true },
        CustomAccessibilityAction(tr("明るくする")) { brightness = (brightness + 0.1f).coerceAtMost(1f); true },
        CustomAccessibilityAction(tr("暗くする")) { brightness = (brightness - 0.1f).coerceAtLeast(0f); true },
    )
    val hueLabel = tr("色相")

    FiloDialog(
        title = label,
        onDismiss = onDismiss,
        buttons = {
            FiloButton(tr("キャンセル"), onDismiss)
            FiloButton(tr("完了"), { onPick(hexColor(Color.hsv(hue, saturation, brightness))) }, kind = ButtonKind.Primary)
        },
    ) {
        fun pickArea(offset: Offset, width: Int, height: Int) {
            saturation = (offset.x / width).coerceIn(0f, 1f)
            brightness = 1f - (offset.y / height).coerceIn(0f, 1f)
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(180.dp)
                .clip(shape)
                .background(Brush.horizontalGradient(listOf(Color.White, Color.hsv(hue, 1f, 1f))))
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)))
                .border(1.dp, colors.control, shape)
                .colorKeys(squareSource) { x, y ->
                    saturation = (saturation + x * COLOR_STEP).coerceIn(0f, 1f)
                    brightness = (brightness + y * COLOR_STEP).coerceIn(0f, 1f)
                }
                .semantics {
                    contentDescription = label
                    stateDescription = squareState
                    customActions = squareActions
                }
                .pointerInput(Unit) { detectTapGestures { pickArea(it, size.width, size.height) } }
                .pointerInput(Unit) {
                    detectDragGestures(onDragStart = { pickArea(it, size.width, size.height) }) { change, _ ->
                        pickArea(change.position, size.width, size.height)
                    }
                }
                .drawWithContent {
                    drawContent()
                    val center = Offset(saturation * size.width, (1f - brightness) * size.height)
                    drawCircle(Color.White, radius = 8.dp.toPx(), center = center, style = Stroke(2.dp.toPx()))
                    drawCircle(Color.Black.copy(alpha = 0.4f), radius = 9.dp.toPx(), center = center, style = Stroke(1.dp.toPx()))
                },
        )
        fun pickHue(x: Float, width: Int) {
            hue = (x / width).coerceIn(0f, 1f) * 360f
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(24.dp)
                .clip(shape)
                .background(Brush.horizontalGradient((0..6).map { Color.hsv(it * 60f % 360f, 1f, 1f) }))
                .border(1.dp, colors.control, shape)
                .colorKeys(hueSource) { x, _ -> hue = (hue + x * 360 * COLOR_STEP).coerceIn(0f, 360f) }
                .semantics {
                    contentDescription = hueLabel
                    progressBarRangeInfo = ProgressBarRangeInfo(hue, 0f..360f)
                    setProgress { value -> hue = value.coerceIn(0f, 360f); true }
                }
                .pointerInput(Unit) { detectTapGestures { pickHue(it.x, size.width) } }
                .pointerInput(Unit) {
                    detectDragGestures(onDragStart = { pickHue(it.x, size.width) }) { change, _ ->
                        pickHue(change.position.x, size.width)
                    }
                }
                .drawWithContent {
                    drawContent()
                    val x = (hue / 360f) * size.width
                    drawRect(
                        Color.White,
                        topLeft = Offset(x - 2.dp.toPx(), 0f),
                        size = size.copy(width = 4.dp.toPx()),
                        style = Stroke(2.dp.toPx()),
                    )
                },
        )
        Box(
            Modifier
                .fillMaxWidth()
                .height(28.dp)
                .clip(shape)
                .background(Color.hsv(hue, saturation, brightness))
                .border(1.dp, colors.border, shape),
        )
    }
}

private fun hexColor(color: Color): String = String.format("#%06X", color.toArgb() and 0xFFFFFF)

private const val COLOR_STEP = 0.02f

/** The arrow keys, as steps to the right and up. */
@Composable
private fun Modifier.colorKeys(source: MutableInteractionSource, onStep: (x: Int, y: Int) -> Unit): Modifier = this
    .onKeyEvent { event ->
        val (x, y) = when (event.nativeKeyEvent.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> -1 to 0
            KeyEvent.KEYCODE_DPAD_RIGHT -> 1 to 0
            KeyEvent.KEYCODE_DPAD_UP -> 0 to 1
            KeyEvent.KEYCODE_DPAD_DOWN -> 0 to -1
            else -> return@onKeyEvent false
        }
        if (event.nativeKeyEvent.action == KeyEvent.ACTION_DOWN) onStep(x, y)
        true
    }
    .focusable(interactionSource = source)
    .indication(source, LocalIndication.current)
