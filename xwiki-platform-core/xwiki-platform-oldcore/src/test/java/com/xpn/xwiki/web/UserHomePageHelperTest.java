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
package com.xpn.xwiki.web;

import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.xwiki.model.EntityType;
import org.xwiki.model.reference.DocumentReference;

import com.xpn.xwiki.XWiki;
import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;
import com.xpn.xwiki.user.api.XWikiGroupService;
import com.xpn.xwiki.user.api.XWikiRightService;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Validate {@link UserHomePageHelper}.
 *
 * @version $Id$
 */
class UserHomePageHelperTest
{
    private static final String WIKI = "xwiki";

    private static final DocumentReference HOME_REFERENCE = new DocumentReference(WIKI, "Main", "WebHome");

    private static final DocumentReference TARGET_REFERENCE = new DocumentReference(WIKI, "Sandbox", "WebHome");

    private static final DocumentReference USER_REFERENCE = new DocumentReference(WIKI, "XWiki", "Alice");

    private static final DocumentReference USERS_CLASS_REFERENCE = new DocumentReference(WIKI, "XWiki", "XWikiUsers");

    private static final String TARGET_FULL_NAME = "Sandbox.WebHome";

    private static final String TARGET_URL = "/xwiki/bin/view/Sandbox/";

    private static final String USER = "XWiki.Alice";

    private XWikiContext context;

    private XWiki xwiki;

    private XWikiRequest request;

    private XWikiDocument homeDocument;

    private BaseObject userObject;

    private XWikiGroupService groupService;

    private XWikiDocument targetDocument;

    @BeforeEach
    void setUp() throws Exception
    {
        this.context = mock(XWikiContext.class);
        this.xwiki = mock(XWiki.class);
        this.request = mock(XWikiRequest.class);
        this.homeDocument = new XWikiDocument(HOME_REFERENCE);
        this.targetDocument = mock(XWikiDocument.class);
        this.userObject = mock(BaseObject.class);
        this.groupService = mock(XWikiGroupService.class);

        when(this.context.getWiki()).thenReturn(this.xwiki);
        when(this.context.getDoc()).thenReturn(this.homeDocument);
        when(this.context.getUserReference()).thenReturn(USER_REFERENCE);
        when(this.context.getUser()).thenReturn(USER);
        when(this.context.getRequest()).thenReturn(this.request);
        when(this.context.getWikiId()).thenReturn(WIKI);

        when(this.xwiki.getDefaultSpace(this.context)).thenReturn("Main");
        when(this.xwiki.getDefaultPage(this.context)).thenReturn("WebHome");

        // User profile.
        XWikiDocument userDocument = mock(XWikiDocument.class);
        when(userDocument.getXObject(USERS_CLASS_REFERENCE)).thenReturn(this.userObject);
        when(this.xwiki.getDocument(USER_REFERENCE, this.context)).thenReturn(userDocument);
        when(this.userObject.getStringValue(UserHomePageHelper.PREFERENCE_NAME)).thenReturn("");

        // Group defaults and candidate list: absent by default.
        stubConfig("GroupDefaults", null);
        stubConfig("HomePageConfig", null);

        // Target page.
        when(this.targetDocument.getFullName()).thenReturn(TARGET_FULL_NAME);
        when(this.targetDocument.isNew()).thenReturn(false);
        when(this.xwiki.getDocument(TARGET_REFERENCE, this.context)).thenReturn(this.targetDocument);
        when(this.xwiki.getDocumentReference(TARGET_FULL_NAME, EntityType.DOCUMENT, this.context))
            .thenReturn(TARGET_REFERENCE);

        XWikiRightService rightService = mock(XWikiRightService.class);
        when(rightService.hasAccessLevel(eq("view"), anyString(), anyString(), any(XWikiContext.class)))
            .thenReturn(true);
        when(this.xwiki.getRightService()).thenReturn(rightService);

        when(this.xwiki.getGroupService(this.context)).thenReturn(this.groupService);
    }

    private void stubConfig(String pageName, String content) throws Exception
    {
        DocumentReference reference = new DocumentReference(WIKI, "HomePage", pageName);
        XWikiDocument document = mock(XWikiDocument.class);
        when(document.isNew()).thenReturn(content == null);
        when(document.getContent()).thenReturn(content == null ? "" : content);
        when(this.xwiki.getDocument(reference, this.context)).thenReturn(document);
    }

    private void stubUserValue(String value)
    {
        when(this.userObject.getStringValue(UserHomePageHelper.PREFERENCE_NAME)).thenReturn(value);
    }

    private void stubTargetURL() throws Exception
    {
        when(this.xwiki.getURL(eq(TARGET_REFERENCE), eq("view"), nullable(String.class), nullable(String.class),
            any(XWikiContext.class))).thenReturn(TARGET_URL);
    }

    @Test
    void redirectToConfiguredPage() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        stubTargetURL();

        assertEquals(TARGET_URL,
            UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void redirectKeepsTheQueryString() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        when(this.request.getQueryString()).thenReturn("a=1&b=2");
        when(this.xwiki.getURL(TARGET_REFERENCE, "view", "a=1&b=2", null, this.context)).thenReturn(TARGET_URL);

        assertEquals(TARGET_URL, UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void anonymousUserIsNotRedirected() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        when(this.context.getUserReference()).thenReturn(null);

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void otherPagesAreNotRedirected() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        when(this.context.getDoc()).thenReturn(new XWikiDocument(new DocumentReference(WIKI, "Main", "Other")));

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void noPreferenceMeansNoRedirect() throws Exception
    {
        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void groupDefaultIsUsedWhenTheUserDidNotChoose() throws Exception
    {
        stubConfig("GroupDefaults", "XWiki.OtherGroup=Sandbox.WebHome\nXWiki.SalesGroup=Sandbox.WebHome");
        when(this.groupService.listGroupsForUser(USER, this.context))
            .thenReturn(List.of("XWiki.SalesGroup"));
        stubTargetURL();

        assertEquals(TARGET_URL, UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void userChoiceWinsOverGroupDefault() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        stubConfig("GroupDefaults", "XWiki.SalesGroup=Other.Page");
        stubTargetURL();

        assertEquals(TARGET_URL, UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void wikiDefaultIsUsedAsLastResort() throws Exception
    {
        when(this.xwiki.getXWikiPreference(UserHomePageHelper.PREFERENCE_NAME, "", this.context))
            .thenReturn(TARGET_FULL_NAME);
        stubTargetURL();

        assertEquals(TARGET_URL, UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void pageOutsideTheCandidateListIsIgnored() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        stubConfig("HomePageConfig", "Dashboard.WebHome");

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void spaceWildcardInTheCandidateListIsAccepted() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        stubConfig("HomePageConfig", "Sandbox.*");
        stubTargetURL();

        assertEquals(TARGET_URL, UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void targetEqualToHomePageIsIgnored() throws Exception
    {
        stubUserValue("Main.WebHome");
        when(this.xwiki.getDocumentReference("Main.WebHome", EntityType.DOCUMENT, this.context))
            .thenReturn(HOME_REFERENCE);

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void missingTargetPageIsIgnored() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        when(this.targetDocument.isNew()).thenReturn(true);

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void forbiddenTargetPageIsIgnored() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        XWikiRightService rightService = mock(XWikiRightService.class);
        when(rightService.hasAccessLevel(anyString(), anyString(), anyString(), any(XWikiContext.class)))
            .thenReturn(false);
        when(this.xwiki.getRightService()).thenReturn(rightService);

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void invalidReferenceIsIgnored() throws Exception
    {
        stubUserValue("not a valid reference");
        when(this.xwiki.getDocumentReference("not a valid reference", EntityType.DOCUMENT, this.context))
            .thenThrow(new IllegalArgumentException("invalid"));

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void specificViewerIsNotRedirected() throws Exception
    {
        stubUserValue(TARGET_FULL_NAME);
        when(this.request.getParameter("viewer")).thenReturn("comments");

        assertNull(UserHomePageHelper.getRedirectURL(this.context));
    }

    @Test
    void normalizeReturnsTheFullName() throws Exception
    {
        assertEquals(TARGET_FULL_NAME, UserHomePageHelper.normalize(this.context, TARGET_FULL_NAME));
    }

    @Test
    void validateRejectsUnknownPage() throws Exception
    {
        assertEquals("页面不存在，或者页面引用格式不正确。",
            UserHomePageHelper.validate(this.context, "Missing.Page"));
    }

    @Test
    void validateAcceptsAllowedPage() throws Exception
    {
        when(this.xwiki.getDocumentReference(TARGET_FULL_NAME, EntityType.DOCUMENT, this.context))
            .thenReturn(TARGET_REFERENCE);

        assertNull(UserHomePageHelper.validate(this.context, TARGET_FULL_NAME));
    }
}
