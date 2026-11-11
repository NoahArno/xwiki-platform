/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package com.xpn.xwiki.user.impl.xwiki;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;

import org.apache.commons.lang3.StringUtils;
import org.xwiki.jakartabridge.servlet.JakartaServletBridge;

/**
 * Remembers the page a guest tried to access before being sent to the login page, so that an external SSO login
 * (OA/知悉) can bring the user back to that page instead of dropping them on the wiki home page.
 * <p>
 * The target is stored in the HTTP session. This is required because the external SSO entry point cannot carry a
 * return URL: the user leaves the wiki, authenticates on the portal, and comes back through {@code /oa-login} or
 * {@code /zhixi-login} where the session is read again.
 *
 * @version $Id$
 */
public final class LoginRedirectHelper
{
    private static final String SESSION_TARGET_KEY = "xwiki.authentication.pendingTarget";

    private static final String SESSION_TARGET_TIME_KEY = "xwiki.authentication.pendingTargetTime";

    /**
     * Pending targets older than this are ignored, so that a stale target does not surprise the user after an
     * unrelated login performed much later.
     */
    private static final long MAX_TARGET_AGE = 30L * 60L * 1000L;

    private static final String LOGIN_ACTION_PATH = "/bin/login/";

    private static final String LOGOUT_ACTION_PATH = "/bin/logout/";

    private LoginRedirectHelper()
    {
    }

    /**
     * Remember the current request URL for the next successful SSO login. Only GET requests are remembered; AJAX
     * requests, login/logout pages and non local URLs are ignored.
     *
     * @param request the current request, using the {@code javax} API (SecurityFilter)
     */
    public static void rememberTarget(javax.servlet.http.HttpServletRequest request)
    {
        rememberTarget(JakartaServletBridge.toJakarta(request));
    }

    /**
     * Remember the current request URL for the next successful SSO login. Only GET requests are remembered; AJAX
     * requests, login/logout pages and non local URLs are ignored.
     *
     * @param request the current request
     */
    public static void rememberTarget(HttpServletRequest request)
    {
        if (!"GET".equalsIgnoreCase(request.getMethod())) {
            return;
        }

        // A page can issue AJAX requests that are denied; they must not replace the page the user asked for.
        if (isAjaxRequest(request)) {
            return;
        }

        String target = getRequestUrl(request);
        if (!isSafeTarget(target)) {
            return;
        }

        HttpSession session = request.getSession(true);
        session.setAttribute(SESSION_TARGET_KEY, target);
        session.setAttribute(SESSION_TARGET_TIME_KEY, System.currentTimeMillis());
    }

    /**
     * Read and forget the target remembered by {@link #rememberTarget(HttpServletRequest)}. Returns {@code null} if
     * there is no target, if it is too old or if it is not a safe local URL.
     *
     * @param request the current request
     * @return the URL to redirect to after a successful login, or {@code null}
     */
    public static String consumeTarget(HttpServletRequest request)
    {
        HttpSession session = request.getSession(false);
        if (session == null) {
            return null;
        }

        Object target = session.getAttribute(SESSION_TARGET_KEY);
        Object timestamp = session.getAttribute(SESSION_TARGET_TIME_KEY);
        session.removeAttribute(SESSION_TARGET_KEY);
        session.removeAttribute(SESSION_TARGET_TIME_KEY);

        if (!(target instanceof String) || !isSafeTarget((String) target)) {
            return null;
        }

        if (timestamp instanceof Long && System.currentTimeMillis() - (Long) timestamp > MAX_TARGET_AGE) {
            return null;
        }

        return (String) target;
    }

    private static String getRequestUrl(HttpServletRequest request)
    {
        String uri = request.getRequestURI();
        if (StringUtils.isEmpty(uri)) {
            return null;
        }

        String queryString = request.getQueryString();
        return StringUtils.isEmpty(queryString) ? uri : uri + '?' + queryString;
    }

    private static boolean isAjaxRequest(HttpServletRequest request)
    {
        return "1".equals(request.getParameter("ajax"))
            || "XMLHttpRequest".equalsIgnoreCase(request.getHeader("X-Requested-With"));
    }

    /**
     * @param target the URL to check
     * @return {@code true} if the URL is a local path that can safely be used in a redirect (prevents open
     *         redirects)
     */
    static boolean isSafeTarget(String target)
    {
        return target != null
            // Must be an absolute path on this host.
            && target.startsWith("/")
            // "//host/path" and "/\host/path" are interpreted as protocol-relative URLs by browsers.
            && !target.startsWith("//")
            && target.indexOf('\\') < 0
            // No header injection.
            && target.indexOf('\r') < 0
            && target.indexOf('\n') < 0
            // Never redirect back to the login/logout pages themselves.
            && !target.contains(LOGIN_ACTION_PATH)
            && !target.contains(LOGOUT_ACTION_PATH);
    }
}
