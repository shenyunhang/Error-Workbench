package cn.example.errorworkbench

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 去手写（实验）上传前的预处理：按 EXIF 方向旋正，按归一化题界裁出单题，
 * 长边缩到不超过 maxLongSide，再存成 JPEG。只读写应用私有目录，不需要权限。
 */
class ImageCropModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = MODULE_NAME

    @ReactMethod
    fun cropToJpeg(
        sourcePath: String,
        x: Double,
        y: Double,
        width: Double,
        height: Double,
        maxLongSide: Double,
        destinationPath: String,
        promise: Promise,
    ) {
        try {
            val limitForSampling = maxLongSide.roundToInt().coerceAtLeast(64)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(sourcePath, bounds)
            val decodeOptions = BitmapFactory.Options().apply {
                inSampleSize = computeSampleSize(
                    bounds.outWidth,
                    bounds.outHeight,
                    width.coerceIn(0.0, 1.0),
                    height.coerceIn(0.0, 1.0),
                    limitForSampling,
                )
            }
            val decoded = BitmapFactory.decodeFile(sourcePath, decodeOptions)
            if (decoded == null) {
                promise.reject("IMAGE_CROP_DECODE_FAILED", "无法读取原图：$sourcePath")
                return
            }
            val oriented = applyExifOrientation(sourcePath, decoded)
            val left = (x.coerceIn(0.0, 1.0) * oriented.width).roundToInt()
            val top = (y.coerceIn(0.0, 1.0) * oriented.height).roundToInt()
            val cropWidth = (width.coerceIn(0.0, 1.0) * oriented.width).roundToInt()
                .coerceIn(1, oriented.width - left.coerceAtMost(oriented.width - 1))
            val cropHeight = (height.coerceIn(0.0, 1.0) * oriented.height).roundToInt()
                .coerceIn(1, oriented.height - top.coerceAtMost(oriented.height - 1))
            val cropped = Bitmap.createBitmap(
                oriented,
                left.coerceAtMost(oriented.width - 1),
                top.coerceAtMost(oriented.height - 1),
                cropWidth,
                cropHeight,
            )
            val longSide = max(cropped.width, cropped.height)
            val limit = maxLongSide.roundToInt().coerceAtLeast(64)
            val output = if (longSide > limit) {
                val scale = limit.toDouble() / longSide
                Bitmap.createScaledBitmap(
                    cropped,
                    (cropped.width * scale).roundToInt().coerceAtLeast(1),
                    (cropped.height * scale).roundToInt().coerceAtLeast(1),
                    true,
                )
            } else {
                cropped
            }
            val destination = File(destinationPath)
            destination.parentFile?.mkdirs()
            FileOutputStream(destination).use { stream ->
                output.compress(Bitmap.CompressFormat.JPEG, 90, stream)
            }
            val result = Arguments.createMap().apply {
                putInt("width", output.width)
                putInt("height", output.height)
            }
            promise.resolve(result)
        } catch (error: Exception) {
            promise.reject("IMAGE_CROP_FAILED", error.message, error)
        }
    }

    /**
     * 取最大的 2 的幂作为降采样倍数，同时保证裁出的题目长边不低于 limit。
     * EXIF 旋转前后宽高可能互换，所以取两种朝向下较短的题目长边，宁可少降一档。
     */
    private fun computeSampleSize(
        imageWidth: Int,
        imageHeight: Int,
        regionWidth: Double,
        regionHeight: Double,
        limit: Int,
    ): Int {
        if (imageWidth <= 0 || imageHeight <= 0) {
            return 1
        }
        val regionLongSide = minOf(
            max(regionWidth * imageWidth, regionHeight * imageHeight),
            max(regionWidth * imageHeight, regionHeight * imageWidth),
        )
        var sampleSize = 1
        while (regionLongSide / (sampleSize * 2) >= limit) {
            sampleSize *= 2
        }
        return sampleSize
    }

    private fun applyExifOrientation(path: String, bitmap: Bitmap): Bitmap {
        val orientation = try {
            ExifInterface(path).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL,
            )
        } catch (error: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.preScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.preScale(1f, -1f)
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    companion object {
        const val MODULE_NAME = "ImageCrop"
    }
}
