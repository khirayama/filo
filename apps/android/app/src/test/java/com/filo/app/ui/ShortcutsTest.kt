package com.filo.app.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShortcutsTest {
    private fun key(char: Char, code: Int = 0, shift: Boolean = false, modified: Boolean = false, repeated: Boolean = false) =
        ShortcutKey(code, char, shift, modified, repeated)

    @Test
    fun articleShortcutsCoverNavigationActionsAndTheBulkOperation() {
        assertEquals(ArticleShortcut.Next, articleShortcut(key('j')))
        assertEquals(ArticleShortcut.Previous, articleShortcut(key('\u0000', KeyEvent.KEYCODE_DPAD_UP)))
        assertEquals(ArticleShortcut.Open, articleShortcut(key('\n', KeyEvent.KEYCODE_ENTER)))
        assertEquals(ArticleShortcut.External, articleShortcut(key('v')))
        assertEquals(ArticleShortcut.Read, articleShortcut(key('m')))
        assertEquals(ArticleShortcut.ReadingList, articleShortcut(key('s')))
        assertEquals(ArticleShortcut.Bookmark, articleShortcut(key('b')))
        assertEquals(ArticleShortcut.Refresh, articleShortcut(key('r')))
        assertEquals(ArticleShortcut.MarkAll, articleShortcut(key('A', shift = true)))
    }

    @Test
    fun onlyMovingRepeatsAndModifiedKeysAreLeftAlone() {
        assertEquals(ArticleShortcut.Next, articleShortcut(key('j', repeated = true)))
        assertNull(articleShortcut(key('m', repeated = true)))
        assertNull(articleShortcut(key('r', modified = true)))
        assertNull(articleShortcut(key('M', shift = true)))
        assertNull(appShortcut(key('1', modified = true)))
    }

    @Test
    fun appShortcutsFollowTheSidebar() {
        assertEquals(AppShortcut.Navigate(AppDestination.AllArticles), appShortcut(key('1')))
        assertEquals(AppShortcut.Navigate(AppDestination.Settings), appShortcut(key('7')))
        assertNull(appShortcut(key('8')))
        assertNull(appShortcut(key('0')))
        assertEquals(AppShortcut.Help, appShortcut(key('?', shift = true)))
        assertEquals(AppShortcut.Back, appShortcut(key('\u001b', KeyEvent.KEYCODE_ESCAPE)))
    }

    @Test
    fun readingShortcutsCoverThePlayer() {
        assertEquals(ReadingShortcut.PlayPause, readingShortcut(key(' ')))
        assertNull(readingShortcut(key(' ', repeated = true)))
        assertEquals(ReadingShortcut.Next, readingShortcut(key('j')))
        assertEquals(ReadingShortcut.Close, readingShortcut(key('\u0000', KeyEvent.KEYCODE_ESCAPE)))
        assertEquals(ReadingShortcut.Help, readingShortcut(key('?', shift = true)))
        assertNull(readingShortcut(key('b')))
    }
}
