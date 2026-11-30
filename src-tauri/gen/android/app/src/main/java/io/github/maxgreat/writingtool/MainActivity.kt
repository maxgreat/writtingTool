package io.github.maxgreat.writingtool

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var keyboardShown = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // The page draws its bottom bar under the navigation bar, as its top
    // bar under the status bar. With three buttons, Android would lay a
    // see-through white or black scrim behind them, a band of another color
    // below the page's bar; without it the bar shows through, as it does
    // around the gesture handle. Before Android 8 the buttons are always
    // white, so they keep the dark scrim there.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // Deprecated from Android 15, which this branch never runs on.
      @Suppress("DEPRECATION")
      window.navigationBarColor = Color.TRANSPARENT
    }
    // Edge to edge, the window no longer shrinks for the on-screen keyboard,
    // so the page would scroll its top bar away to show the caret. Shrink the
    // content instead, by the keyboard's height (which includes the
    // navigation bar under it): the page then ends just above the keyboard.
    // The page is also told whether the keyboard is shown, since from inside
    // it a keyboard and a smaller window (split screen) look the same.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      val shown = insets.isVisible(WindowInsetsCompat.Type.ime())
      if (shown != keyboardShown) {
        keyboardShown = shown
        tellPage()
      }
      insets
    }
    // The side edges are left to the system: with gesture navigation, a swipe
    // from either edge is Back, all along it. The page's own edge swipes (which
    // open the side panels) then only get the edges when Back is a button.
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    // Called before the first page loads, so the page has it from the start.
    webView.addJavascriptInterface(SystemBars(), "androidSystemBars")
  }

  /**
   * window.androidSystemBars.setDark(dark), called by the page
   * (src/core/backend.ts) with the theme it shows. The status and navigation
   * bars are drawn over the page's own bars, so their icons and buttons are
   * then light on a dark page and dark on a light one. Until the page calls,
   * they follow the system's theme (enableEdgeToEdge), which the one chosen
   * in the app's Settings can differ from.
   */
  private inner class SystemBars {
    @JavascriptInterface
    fun setDark(dark: Boolean) {
      // Called on a thread of the WebView's, and windows change on the main one.
      runOnUiThread {
        WindowCompat.getInsetsController(window, window.decorView).run {
          isAppearanceLightStatusBars = !dark
          isAppearanceLightNavigationBars = !dark
        }
      }
    }
  }

  /**
   * Sets data-on-screen-keyboard="shown" or "hidden" on the page's root
   * element and fires "onscreenkeyboardchange" on the window (read by
   * src/ui/useOnScreenKeyboard.ts). Sent when the keyboard is shown or
   * hidden. A page that loads with the keyboard already up has no attribute
   * yet, which counts as hidden, until the keyboard next changes.
   */
  private fun tellPage() {
    val state = if (keyboardShown) "shown" else "hidden"
    webView?.evaluateJavascript(
      "document.documentElement.dataset.onScreenKeyboard='$state';" +
        "window.dispatchEvent(new Event('onscreenkeyboardchange'));",
      null,
    )
  }
}
