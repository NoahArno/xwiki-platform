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

import java.util.HashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Validate {@link LoginRedirectHelper}.
 *
 * @version $Id$
 */
class LoginRedirectHelperTest
{
    private static final String TARGET = "/xwiki/bin/view/Main/WebHome?x=1";

    private final Map<String, Object> attributes = new HashMap<>();

    private HttpSession mockSession()
    {
        HttpSession session = mock(HttpSession.class);
        when(session.getAttribute(anyString())).thenAnswer(invocation -> this.attributes.get(invocation.getArgument(0)));
        doAnswer(invocation -> this.attributes.put(invocation.getArgument(0), invocation.getArgument(1)))
            .when(session).setAttribute(anyString(), any());
        doAnswer(invocation -> this.attributes.remove(invocation.getArgument(0)))
            .when(session).removeAttribute(anyString());
        return session;
    }

    private HttpServletRequest mockRequest(HttpSession session)
    {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getMethod()).thenReturn("GET");
        when(request.getRequestURI()).thenReturn("/xwiki/bin/view/Main/WebHome");
        when(request.getQueryString()).thenReturn("x=1");
        when(request.getSession(true)).thenReturn(session);
        when(request.getSession(false)).thenReturn(session);
        return request;
    }

    @Test
    void rememberAndConsumeTarget()
    {
        HttpSession session = mockSession();
        HttpServletRequest request = mockRequest(session);

        LoginRedirectHelper.rememberTarget(request);

        assertEquals(TARGET, LoginRedirectHelper.consumeTarget(request));
        // The target is single use: consuming it a second time returns null.
        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void nonGetRequestIsNotRemembered()
    {
        HttpSession session = mockSession();
        HttpServletRequest request = mockRequest(session);
        when(request.getMethod()).thenReturn("POST");

        LoginRedirectHelper.rememberTarget(request);

        verify(session, never()).setAttribute(anyString(), any());
        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void ajaxRequestIsNotRemembered()
    {
        HttpSession session = mockSession();
        HttpServletRequest request = mockRequest(session);
        when(request.getParameter("ajax")).thenReturn("1");

        LoginRedirectHelper.rememberTarget(request);

        verify(session, never()).setAttribute(anyString(), any());
        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void loginAndLogoutPagesAreNotRemembered()
    {
        HttpSession session = mockSession();
        HttpServletRequest request = mockRequest(session);

        when(request.getRequestURI()).thenReturn("/xwiki/bin/login/XWiki/XWikiLogin");
        when(request.getQueryString()).thenReturn(null);
        LoginRedirectHelper.rememberTarget(request);
        assertNull(LoginRedirectHelper.consumeTarget(request));

        when(request.getRequestURI()).thenReturn("/xwiki/bin/logout/XWiki/XWikiLogout");
        LoginRedirectHelper.rememberTarget(request);
        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void staleTargetIsIgnored()
    {
        HttpSession session = mockSession();
        HttpServletRequest request = mockRequest(session);

        this.attributes.put("xwiki.authentication.pendingTarget", TARGET);
        this.attributes.put("xwiki.authentication.pendingTargetTime", System.currentTimeMillis() - 31L * 60L * 1000L);

        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void noSessionMeansNoTarget()
    {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getSession(false)).thenReturn(null);

        assertNull(LoginRedirectHelper.consumeTarget(request));
    }

    @Test
    void onlyLocalPathsAreSafe()
    {
        assertTrue(LoginRedirectHelper.isSafeTarget("/xwiki/bin/view/Main/WebHome"));
        assertTrue(LoginRedirectHelper.isSafeTarget("/xwiki/bin/view/Main/WebHome?x=1&y=2"));

        assertFalse(LoginRedirectHelper.isSafeTarget(null));
        assertFalse(LoginRedirectHelper.isSafeTarget(""));
        assertFalse(LoginRedirectHelper.isSafeTarget("http://evil.example.com/"));
        assertFalse(LoginRedirectHelper.isSafeTarget("//evil.example.com/"));
        assertFalse(LoginRedirectHelper.isSafeTarget("/\\evil.example.com/"));
        assertFalse(LoginRedirectHelper.isSafeTarget("/xwiki/bin/view/Main\r\nSet-Cookie: x=y"));
        assertFalse(LoginRedirectHelper.isSafeTarget("/xwiki/bin/login/XWiki/XWikiLogin"));
        assertFalse(LoginRedirectHelper.isSafeTarget("/xwiki/bin/logout/XWiki/XWikiLogout"));
    }
}
