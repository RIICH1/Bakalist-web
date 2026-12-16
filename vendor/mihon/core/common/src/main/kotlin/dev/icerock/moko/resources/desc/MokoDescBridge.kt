package dev.icerock.moko.resources.desc

import android.content.Context
import dev.icerock.moko.resources.PluralsResource
import dev.icerock.moko.resources.StringResource

interface StringDesc {
    fun toString(context: Context): String

    companion object
}

fun StringDesc.Companion.Resource(stringRes: StringResource): StringDesc =
    object : StringDesc {
        override fun toString(context: Context): String = context.getString(stringRes.resourceId)
    }

fun StringDesc.Companion.ResourceFormatted(
    stringRes: StringResource,
    vararg args: Any,
): StringDesc =
    object : StringDesc {
        override fun toString(context: Context): String = context.getString(stringRes.resourceId, *args)
    }

fun StringDesc.Companion.Plural(
    pluralsRes: PluralsResource,
    number: Int,
): StringDesc =
    object : StringDesc {
        override fun toString(context: Context): String =
            context.resources.getQuantityString(pluralsRes.resourceId, number)
    }

fun StringDesc.Companion.PluralFormatted(
    pluralsRes: PluralsResource,
    number: Int,
    vararg args: Any,
): StringDesc =
    object : StringDesc {
        override fun toString(context: Context): String =
            context.resources.getQuantityString(pluralsRes.resourceId, number, *args)
    }
